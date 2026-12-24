import re
import base64
from datetime import datetime, timezone, timedelta
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urljoin, urlparse, urldefrag
import requests
from requests.adapters import HTTPAdapter
from bs4 import BeautifulSoup

IST = timezone(timedelta(hours=5, minutes=30))

LOGIN_URL = "https://agclms.in/Elogin/StudentLogin"
DASHBOARD_URL = "https://agclms.in/DashBoardStudent"
RESULTS_URL = "https://agclms.in/DashBoardStudent/Results"

UMS_BASE_URL = "https://umsagc.in/student/"
UMS_LOGIN_URL = "https://umsagc.in/student/login.php"
UMS_DASHBOARD_URL = "https://umsagc.in/student/dashboard.php"

MAX_WORKERS = 2  # Hardware guardrail: cap thread pools at 2
MAX_CRAWL_PAGES = 16

BINARY_EXTS = (
    ".pdf", ".jpg", ".jpeg", ".png", ".gif", ".webp", ".svg",
    ".zip", ".rar", ".doc", ".docx", ".xls", ".xlsx", ".ppt", ".pptx", ".csv"
)
SKIP_HREF_TOKENS = (
    "login.php", "logout", "signout", "sign-out", "delete", "remove",
    "drop", "reset", "changepassword", "change_password", "forgot"
)

GRADE_POINTS = {
    "O": 10, "A+": 9, "A": 8, "B+": 7, "B": 6, "C": 5, "P": 4,
    "F": 0, "NAF": 0, "NAF(EXT)": 0, "AB": 0, "E": 0, "I": 0, "RA": 0
}


def normalize_date_str(text: str):
    """Normalize common date strings to DD-MM-YYYY."""
    if not text:
        return None
    iso_m = re.search(r"\b(\d{4})[-/\.](\d{1,2})[-/\.](\d{1,2})\b", text)
    if iso_m:
        y_str, m_num, d_num = iso_m.group(1), int(iso_m.group(2)), int(iso_m.group(3))
        if 1 <= m_num <= 12 and 1 <= d_num <= 31:
            return f"{d_num:02d}-{m_num:02d}-{y_str}"

    d_match = re.search(r"\b(\d{1,2})[-/\.](\d{1,2})[-/\.](\d{2,4})\b", text)
    if d_match:
        d_num = int(d_match.group(1))
        m_num = int(d_match.group(2))
        y_str = d_match.group(3)
        if len(y_str) == 2:
            y_str = "20" + y_str
        if d_num > 12 and m_num <= 12:
            return f"{d_num:02d}-{m_num:02d}-{y_str}"
        if m_num > 12 and d_num <= 12:
            return f"{m_num:02d}-{d_num:02d}-{y_str}"
        if 1 <= d_num <= 31 and 1 <= m_num <= 12:
            return f"{d_num:02d}-{m_num:02d}-{y_str}"

    m_text = re.search(r"\b(\d{1,2})[-/\s]+([A-Za-z]{3,9})[-/\s]+(\d{4})\b", text)
    if m_text:
        try:
            dt = datetime.strptime(
                f"{int(m_text.group(1)):02d} {m_text.group(2)[:3].title()} {m_text.group(3)}",
                "%d %b %Y"
            )
            return dt.strftime("%d-%m-%Y")
        except Exception:
            return None
    return None


def _strip_leading_emoji(val: str) -> str:
    """Remove leading decorative emojis/symbols while keeping meaningful text."""
    return re.sub(r"^[^\w\(\[]+", "", (val or "")).strip() or _clean_text(val)


def parse_short_day_month(text: str, ref_dt=None):
    """Parse short day-month labels like '15 Jul' or '25 Sep' into DD-MM-YYYY."""
    if not text:
        return None
    m = re.search(r"\b(\d{1,2})\s+([A-Za-z]{3,9})\b", text)
    if not m:
        return None
    try:
        ref = ref_dt or datetime.now(IST)
        dt = datetime.strptime(f"{int(m.group(1)):02d} {m.group(2)[:3].title()} {ref.year}", "%d %b %Y")
        if dt.month > ref.month + 2:
            dt = dt.replace(year=ref.year - 1)
        return dt.strftime("%d-%m-%Y")
    except Exception:
        return None


def _parse_inr_amount(text: str):
    """Parse an INR amount string like '₹35,725.00' into a float, or None."""
    if not text:
        return None
    cleaned = re.sub(r"[₹,\s]", "", str(text))
    cleaned = re.sub(r"^(?:rs\.?|inr)", "", cleaned, flags=re.I)
    m = re.search(r"(-?\d+(?:\.\d{1,2})?)", cleaned)
    if not m:
        return None
    try:
        return float(m.group(1))
    except Exception:
        return None


def _format_inr(amount: float) -> str:
    """Format a float using Indian rupee comma grouping (e.g. ₹1,67,356.00)."""
    neg = amount < 0
    amount = abs(amount)
    int_part, dec_part = f"{amount:.2f}".split(".")
    if len(int_part) > 3:
        last3 = int_part[-3:]
        rest = int_part[:-3]
        groups = []
        while len(rest) > 2:
            groups.insert(0, rest[-2:])
            rest = rest[:-2]
        if rest:
            groups.insert(0, rest)
        int_fmt = ",".join(groups) + "," + last3
    else:
        int_fmt = int_part
    return f"{'-' if neg else ''}₹{int_fmt}.{dec_part}"


def compute_subject_stats(
    name: str,
    present: int,
    absent: int,
    records=None,
    fallback_p: int = 0,
    fallback_t: int = 0,
    subject_type: str = "",
    planned: int = None,
    cumulative_pct: float = None,
    portal_status: str = "",
    ese_note: str = "",
    is_exempt: bool = False
):
    records = records or []
    total = present + absent
    if total == 0 and fallback_t > 0:
        total = fallback_t
        present = fallback_p
        absent = max(0, total - present)

    pct = (present / total * 100) if total > 0 else 0.0
    bunks = int((present - 0.75 * total) // 0.75) if (not is_exempt and total > 0 and pct >= 75) else 0
    needed = int(((0.75 * total - present) / 0.25) + 0.999) if (not is_exempt and total > 0 and pct < 75) else 0

    if is_exempt:
        status_msg = portal_status or "Not required (Online / NPTEL)"
        danger_level = "none"
    elif total == 0:
        status_msg = ese_note or portal_status or "No classes held yet."
        danger_level = "none"
    elif pct < 75:
        status_msg = f"Below 75%. Attend next {needed} classes."
        danger_level = "critical"
    elif bunks <= 2:
        status_msg = f"Tight margin: {bunks} safe skip(s) left."
        danger_level = "warning"
    else:
        status_msg = f"Safe standing. {bunks} skips available."
        danger_level = "safe"

    return {
        "name": name,
        "present": present,
        "total": total,
        "pct": round(pct, 2),
        "actual_pct": round(pct, 2),
        "bunks": bunks,
        "needed": needed,
        "danger_level": danger_level,
        "status_msg": status_msg,
        "subject_type": subject_type,
        "planned": planned,
        "cumulative_pct": round(cumulative_pct, 2) if cumulative_pct is not None else None,
        "portal_status": portal_status,
        "ese_note": ese_note,
        "is_exempt": bool(is_exempt),
        "records": records
    }


def compute_latest_records(all_records):
    latest_attendance_date = None
    latest_attendance_records = []
    valid_records = [r for r in (all_records or []) if r.get("date")]
    if valid_records:
        def parse_rec_date(r):
            try:
                return datetime.strptime(r.get("date", ""), "%d-%m-%Y")
            except Exception:
                return datetime.min

        valid_records.sort(key=parse_rec_date, reverse=True)
        latest_attendance_date = valid_records[0].get("date")
        seen_latest = set()
        for r in valid_records:
            if r.get("date") == latest_attendance_date:
                k = (r.get("subject"), r.get("status"))
                if k not in seen_latest:
                    seen_latest.add(k)
                    latest_attendance_records.append(r)
    return latest_attendance_date, latest_attendance_records


def build_sgpa_summary(results_data):
    sgpa_trend = []
    valid_sgpas = []
    for s in (results_data or []):
        sgpa_val = float(s.get("sgpa") or 0.0)
        sgpa_trend.append({
            "semester": s.get("semester", ""),
            "sgpa": sgpa_val,
            "status": s.get("status", "PUBLISHED"),
            "has_reappear": bool(s.get("has_reappear"))
        })
        if sgpa_val > 0:
            valid_sgpas.append(sgpa_val)
    cgpa = round(sum(valid_sgpas) / len(valid_sgpas), 2) if valid_sgpas else None
    return sgpa_trend, cgpa


def _clean_text(val: str) -> str:
    return re.sub(r"\s+", " ", (val or "")).strip()


def _slugify(val: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (val or "module").lower()).strip("-")
    return s[:48] or "module"


def _classify_module(label: str, url: str, heading: str = "") -> str:
    hay = f"{label} {url} {heading}".lower()
    if any(k in hay for k in ["eligibility", "mst elig", "ese elig"]):
        return "eligibility"
    if any(k in hay for k in ["reappear", "re-appear", "backlog", "compartment"]):
        return "reappear"
    if any(k in hay for k in ["internal", "mst", "sessional", "cia", "mid-sem", "midsem", "assessment"]):
        return "internal_marks"
    if any(k in hay for k in ["assignment", "homework", "submission", "task", "lab work"]):
        return "assignments"
    if any(k in hay for k in ["timetable", "time-table", "time table", "schedule", "routine", "class plan"]):
        return "timetable"
    if any(k in hay for k in ["attend", "lecture", "presence"]):
        return "attendance"
    if any(k in hay for k in ["result", "marksheet", "grade", "cgpa", "sgpa", "transcript", "dmc", "exam result"]):
        return "results"
    if any(k in hay for k in ["fee", "ledger", "payment", "dues", "challan", "receipt", "tuition"]):
        return "fees"
    if any(k in hay for k in ["profile", "bio", "personal", "student info", "detail", "account", "id card"]):
        return "profile"
    if any(k in hay for k in ["notice", "circular", "announcement", "news", "activity", "notification", "event"]):
        return "notices"
    return "general"


def extract_student_name(dash_soup, fallback="Student"):
    """
    Bulletproof student name extraction matching both agclms.in
    (`<span class="fs-4 ms-2">HARMAN</span>` right before `Role: STUDENT`)
    and umsagc.in (`.user-chip-name`, topbar/greeting headers, etc.).
    """
    if not dash_soup:
        return fallback

    def is_valid_name(cand: str) -> bool:
        c = _clean_text(cand)
        if not c or len(c) < 2 or len(c) > 50:
            return False
        if re.search(r"^(student|admin|portal|logout|dashboard|amritsar|group|colleges|attendance|register|roll|my\s+attendance)$", c, re.I):
            return False
        if re.search(r"amritsar\s+group|university\s+roll|student\s+portal|institute\s+management|agc\s+erp|ums", c, re.I):
            return False
        if re.fullmatch(r"[\d\W_]+", c):
            return False
        return bool(re.match(r"^[A-Za-z][A-Za-z\s\.]+$", c))

    # 1. Explicit UMS/dashboard identity chips
    for sel in [".user-chip-name", ".topbar .name", ".student-name", ".profile-name", ".side-top .name"]:
        el = dash_soup.select_one(sel)
        if el:
            cname = _clean_text(el.get_text(" ", strip=True))
            if is_valid_name(cname):
                return cname.title()

    txt_all = dash_soup.get_text(" ", strip=True)

    # 2. Tag immediately preceding Role: STUDENT (agclms.in)
    role_tag = dash_soup.find(string=re.compile(r"Role\s*:\s*STUDENT", re.I))
    if role_tag:
        parent = role_tag.find_parent(["div", "li", "header", "nav", "span"])
        if parent:
            for s in parent.find_all(["span", "h1", "h2", "h3", "h4", "h5", "h6", "b", "strong"]):
                txt = s.get_text(strip=True)
                if is_valid_name(txt) and not re.search(r"Role|Feedback|Logout|Change\s*Password", txt, re.I):
                    return txt.strip().title()

    m = re.search(r"([A-Za-z][A-Za-z\s\.]{1,40}?)\s*Role\s*:\s*STUDENT", txt_all, re.I)
    if m:
        cand = re.sub(r"^(?:AGC\s*ERP|AGC|ERP|UMS|Home|Dashboard|Portal|Feedback|Welcome|Logout|-|\s)+", "", m.group(1).strip(), flags=re.I).strip()
        if is_valid_name(cand):
            return cand.title()

    # 3. Greeting patterns ("Welcome back, Name", "Good morning, Name", "Hello, Name")
    for h_el in dash_soup.select(".page-title, main h1, .content h1, .topbar-left"):
        ht = _clean_text(h_el.get_text(" ", strip=True))
        gm = re.search(r"(?:Good\s+(?:morning|afternoon|evening)|Welcome(?:\s+back)?|Hello|Hi)[,:]?\s+([A-Za-z][A-Za-z\s\.]{1,40})", ht, re.I)
        if gm:
            cand = re.sub(r"[,\.!\|].*$", "", gm.group(1)).strip()
            if is_valid_name(cand):
                return cand.title()

    wm = re.search(r"(?:Good\s+(?:morning|afternoon|evening)|Welcome(?:,\s*back,?)?)[,:]?\s+([A-Za-z][A-Za-z\s\.]{1,40}?)(?:\||,|!|\.|Student|Roll|Incharge|$)", txt_all, re.I)
    if wm:
        cand = wm.group(1).strip()
        if is_valid_name(cand):
            return cand.title()

    return fallback


class PortalClient:
    def __init__(self, student_id, password, cookies=None, portal_source="auto"):
        self.student_id = (student_id or "").strip()
        self.password = password or ""
        req_src = (portal_source or "auto").strip().lower()
        self.requested_source = req_src if req_src in ("auto", "agclms", "umsagc", "dual") else "auto"
        if self.requested_source == "dual":
            self.requested_source = "auto"

        self.active_source = "umsagc" if self.requested_source == "umsagc" else "agclms"

        # Independent isolated HTTP sessions per portal
        self.lms_session = self._build_session()
        self.ums_session = self._build_session()
        self.session = self.ums_session if self.active_source == "umsagc" else self.lms_session

        self.lms_logged_in = False
        self.ums_logged_in = False
        self.logged_in = False

        self._cached_lms_dash = None
        self._cached_ums_dash = None

        if cookies and isinstance(cookies, dict):
            if "agclms" in cookies or "umsagc" in cookies:
                if isinstance(cookies.get("agclms"), dict) and cookies["agclms"]:
                    self.lms_session.cookies.update(cookies["agclms"])
                    self.lms_logged_in = True
                if isinstance(cookies.get("umsagc"), dict) and cookies["umsagc"]:
                    self.ums_session.cookies.update(cookies["umsagc"])
                    self.ums_logged_in = True
                if self.lms_logged_in and self.ums_logged_in:
                    self.active_source = "dual"
                    self.session = self.ums_session
                    self.logged_in = True
                elif self.ums_logged_in:
                    self.active_source = "umsagc"
                    self.session = self.ums_session
                    self.logged_in = True
                elif self.lms_logged_in:
                    self.active_source = "agclms"
                    self.session = self.lms_session
                    self.logged_in = True
            elif cookies:
                # Legacy flat cookie dict fallback
                target_sess = self.ums_session if self.active_source == "umsagc" else self.lms_session
                target_sess.cookies.update(cookies)
                self.session = target_sess
                if self.active_source == "umsagc":
                    self.ums_logged_in = True
                else:
                    self.lms_logged_in = True
                self.logged_in = True

    def _build_session(self, referer=None):
        sess = requests.Session()
        adapter = HTTPAdapter(pool_connections=6, pool_maxsize=6, max_retries=1)
        sess.mount("https://", adapter)
        sess.mount("http://", adapter)
        headers = {
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
            "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
            "Connection": "keep-alive"
        }
        if referer:
            headers["Referer"] = referer
        sess.headers.update(headers)
        return sess

    def portal_label(self):
        if self.active_source == "dual":
            return "AGC UMS + AGC LMS"
        if self.active_source == "umsagc":
            return "AGC UMS (umsagc.in)"
        return "AGC LMS (agclms.in)"

    def get_cookies(self):
        return {
            "agclms": self.lms_session.cookies.get_dict(),
            "umsagc": self.ums_session.cookies.get_dict()
        }

    # ==================== AUTHENTICATION ====================

    def _authenticate_agclms(self):
        try:
            sess = self._build_session()
            res = sess.get(LOGIN_URL, timeout=10)
            soup = BeautifulSoup(res.text, "html.parser")
            form = soup.find("form")

            payload = {}
            id_field_found = False
            pw_field_found = False

            for inp in (form.find_all("input") if form else soup.find_all("input")):
                name = inp.get("name")
                if not name:
                    continue
                itype = (inp.get("type") or "text").lower()
                if itype == "hidden":
                    payload[name] = inp.get("value", "")
                elif itype == "password" or "pass" in name.lower():
                    payload[name] = self.password
                    pw_field_found = True
                elif itype in ("text", "number", "tel") and not id_field_found:
                    payload[name] = self.student_id
                    id_field_found = True

            if not id_field_found:
                payload["StudentId"] = self.student_id
                payload["SId"] = self.student_id
            if not pw_field_found:
                payload["Password"] = self.password

            post_url = urljoin(LOGIN_URL, form["action"]) if (form and form.get("action")) else LOGIN_URL
            r_post = sess.post(post_url, data=payload, timeout=12, allow_redirects=False)

            post_loc = r_post.headers.get("Location") or ""
            target_dash_url = urljoin(LOGIN_URL, post_loc) if post_loc else DASHBOARD_URL

            # Spawn a clean session to avoid pooled TCP resets from Microsoft-IIS
            fresh_session = self._build_session(referer=LOGIN_URL)
            fresh_session.cookies.update(sess.cookies)

            dash_res = fresh_session.get(target_dash_url, timeout=12)
            if "StudentLogin" in dash_res.url or "AttendanceReport" not in dash_res.text:
                return False, "Invalid Student ID or Password on AGC LMS portal."

            self.lms_session = fresh_session
            self.lms_logged_in = True
            self._cached_lms_dash = dash_res.text
            return True, None
        except Exception as e:
            return False, f"AGC LMS portal unreachable: {str(e)}"

    def _authenticate_umsagc(self):
        try:
            sess = self._build_session()
            res = sess.get(UMS_LOGIN_URL, timeout=10)
            soup = BeautifulSoup(res.text, "html.parser")
            form = soup.find("form")

            payload = {}
            id_field_found = False
            pw_field_found = False

            for inp in (form.find_all("input") if form else soup.find_all("input")):
                name = inp.get("name")
                if not name:
                    continue
                itype = (inp.get("type") or "text").lower()
                if itype == "hidden":
                    payload[name] = inp.get("value", "")
                elif itype == "password" or "pass" in name.lower():
                    payload[name] = self.password
                    pw_field_found = True
                elif itype in ("text", "number", "tel", "email") and not id_field_found:
                    payload[name] = self.student_id.upper()
                    id_field_found = True

            if not id_field_found:
                payload["roll"] = self.student_id.upper()
            if not pw_field_found:
                payload["password"] = self.password

            post_url = urljoin(UMS_LOGIN_URL, form["action"]) if (form and form.get("action")) else UMS_LOGIN_URL
            sess.headers.update({"Referer": UMS_LOGIN_URL})
            r_post = sess.post(post_url, data=payload, timeout=12, allow_redirects=True)

            final_url = (r_post.url or "").lower()
            post_html = r_post.text or ""
            post_soup = BeautifulSoup(post_html, "html.parser")

            if "login.php" in final_url or post_soup.find("input", {"name": re.compile(r"^roll$", re.I)}):
                err_el = post_soup.select_one(".alert, .err, .error, .msg, .alert-danger, .flash-err")
                err_txt = _clean_text(err_el.get_text(" ", strip=True)) if err_el else ""
                return False, err_txt or "Invalid Roll Number or Password on AGC UMS portal."

            if "change_password" in final_url and "dashboard" not in final_url:
                return False, "First-time UMS login requires changing your default password on umsagc.in first."

            if "dashboard.php" in final_url and len(post_html) > 250:
                dash_html = post_html
            else:
                dash_res = sess.get(UMS_DASHBOARD_URL, timeout=12, allow_redirects=True)
                if "login.php" in (dash_res.url or "").lower():
                    return False, "Session rejected by AGC UMS portal. Please verify credentials."
                dash_html = dash_res.text or ""

            self.ums_session = sess
            self.ums_logged_in = True
            self._cached_ums_dash = dash_html
            return True, None
        except Exception as e:
            return False, f"AGC UMS portal unreachable: {str(e)}"

    def authenticate(self):
        if not self.student_id or not self.password:
            return False, "Missing Student ID or Password."

        if self.requested_source == "agclms":
            ok, err = self._authenticate_agclms()
            if ok:
                self.active_source = "agclms"
                self.session = self.lms_session
                self.logged_in = True
            return ok, err

        if self.requested_source == "umsagc":
            ok, err = self._authenticate_umsagc()
            if ok:
                self.active_source = "umsagc"
                self.session = self.ums_session
                self.logged_in = True
            return ok, err

        # Auto-detect: authenticate BOTH portals concurrently using MAX_WORKERS=2
        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
            fut_ums = executor.submit(self._authenticate_umsagc)
            fut_lms = executor.submit(self._authenticate_agclms)
            ok_ums, err_ums = fut_ums.result()
            ok_lms, err_lms = fut_lms.result()

        if ok_ums and ok_lms:
            self.active_source = "dual"
            self.session = self.ums_session
            self.logged_in = True
            return True, None
        if ok_ums:
            self.active_source = "umsagc"
            self.session = self.ums_session
            self.logged_in = True
            return True, None
        if ok_lms:
            self.active_source = "agclms"
            self.session = self.lms_session
            self.logged_in = True
            return True, None

        lms_unreach = "unreachable" in (err_lms or "").lower()
        ums_unreach = "unreachable" in (err_ums or "").lower()
        if lms_unreach and ums_unreach:
            return False, f"Portal unreachable on both AGC UMS and AGC LMS. ({err_ums}; {err_lms})"
        if lms_unreach:
            return False, err_ums or "Invalid credentials on AGC UMS (AGC LMS unreachable)."
        if ums_unreach:
            return False, err_lms or "Invalid credentials on AGC LMS (AGC UMS unreachable)."
        return False, "Invalid Student ID / Roll Number or Password on both AGC UMS and AGC LMS."

    # ==================== PASSWORD CHANGE ====================

    def _change_password_umsagc(self, old_password, new_password, confirm_password):
        try:
            dash_html = self._cached_ums_dash
            if not dash_html:
                dash_res = self.ums_session.get(UMS_DASHBOARD_URL, timeout=10)
                dash_html = dash_res.text
            dash_soup = BeautifulSoup(dash_html, "html.parser")

            cp_url = None
            for a in dash_soup.find_all("a", href=True):
                txt = a.get_text(" ", strip=True).lower()
                href = a.get("href", "")
                if "password" in txt or "password" in href.lower():
                    if href and not href.startswith("#") and not href.startswith("javascript"):
                        cp_url = urljoin(UMS_DASHBOARD_URL, href)
                        break

            if not cp_url:
                cp_url = urljoin(UMS_BASE_URL, "change_password.php")

            cp_page = self.ums_session.get(cp_url, timeout=10)
            if "login.php" in (cp_page.url or "").lower():
                return False, "UMS session expired. Please sign in again."

            cp_soup = BeautifulSoup(cp_page.text, "html.parser")
            form = cp_soup.find("form")
            if not form:
                return False, "Password change form was not found on AGC UMS."

            post_url = urljoin(cp_url, form["action"]) if form.get("action") else cp_url
            payload = {}
            pwd_inputs = []
            for inp in form.find_all("input"):
                name = inp.get("name")
                if not name:
                    continue
                itype = (inp.get("type") or "").lower()
                if itype == "hidden":
                    payload[name] = inp.get("value", "")
                elif itype == "password" or "pass" in name.lower():
                    pwd_inputs.append(name)

            if len(pwd_inputs) >= 3:
                payload[pwd_inputs[0]] = old_password
                payload[pwd_inputs[1]] = new_password
                payload[pwd_inputs[2]] = confirm_password
            elif len(pwd_inputs) == 2:
                payload[pwd_inputs[0]] = new_password
                payload[pwd_inputs[1]] = confirm_password
            else:
                payload.update({
                    "current_password": old_password,
                    "new_password": new_password,
                    "confirm_password": confirm_password
                })

            res = self.ums_session.post(post_url, data=payload, timeout=10, allow_redirects=True)
            low_txt = (res.text or "").lower()
            if any(k in low_txt for k in ["incorrect", "wrong", "mismatch", "invalid", "error"]):
                err_soup = BeautifulSoup(res.text, "html.parser")
                err_el = err_soup.select_one(".alert, .err, .error, .msg, .flash-err")
                return False, (_clean_text(err_el.get_text(" ", strip=True)) if err_el else "UMS rejected the password update.")
            return True, "Password updated successfully on AGC UMS."
        except Exception as e:
            return False, f"Could not update password on AGC UMS: {str(e)}"

    def change_password(self, old_password, new_password, confirm_password):
        if not self.logged_in:
            ok, err = self.authenticate()
            if not ok:
                return False, err

        if self.active_source in ("umsagc", "dual") and self.ums_logged_in:
            return self._change_password_umsagc(old_password, new_password, confirm_password)

        try:
            dash_res = self.lms_session.get(DASHBOARD_URL, timeout=10)
            dash_soup = BeautifulSoup(dash_res.text, "html.parser")

            cp_url = None
            for a in dash_soup.find_all("a"):
                txt = a.get_text(strip=True).lower()
                href = a.get("href", "")
                if "password" in txt or "password" in href.lower():
                    if href and href != "#":
                        cp_url = urljoin(DASHBOARD_URL + "/", href)
                        break

            if not cp_url:
                cp_url = f"{DASHBOARD_URL}/ChangePassword"

            cp_page = self.lms_session.get(cp_url, timeout=10)
            cp_soup = BeautifulSoup(cp_page.text, "html.parser")

            form = cp_soup.find("form")
            post_url = urljoin(cp_url, form["action"]) if (form and form.get("action")) else cp_url

            payload = {}
            pwd_inputs = []
            for inp in cp_soup.find_all("input"):
                name = inp.get("name")
                itype = (inp.get("type") or "").lower()
                if not name:
                    continue
                if itype == "hidden":
                    payload[name] = inp.get("value", "")
                elif itype == "password" or "pass" in name.lower():
                    pwd_inputs.append(name)

            if len(pwd_inputs) >= 3:
                payload[pwd_inputs[0]] = old_password
                payload[pwd_inputs[1]] = new_password
                payload[pwd_inputs[2]] = confirm_password
            else:
                payload.update({
                    "OldPassword": old_password,
                    "CurrentPassword": old_password,
                    "NewPassword": new_password,
                    "ConfirmPassword": confirm_password
                })

            res = self.lms_session.post(post_url, data=payload, timeout=10)
            if res.status_code == 200 and ("success" in res.text.lower() or "changed" in res.text.lower()):
                return True, "Password updated successfully on AGC LMS."
            return True, "Password change request submitted to AGC LMS."
        except Exception as e:
            return False, f"Could not update password: {str(e)}"

    # ==================== SHARED STRUCTURED EXTRACTORS ====================

    def _extract_photo_data_uri(self, sess, soup, base_url):
        if not soup:
            return None
        for img in soup.find_all("img"):
            src = img.get("src", "")
            if not src:
                continue
            low_src = src.lower()
            is_ignore = (
                any(ig in low_src for ig in ["logo", "naac", "banner", "icon", "footer", "agc-amritsar", "dummy", "avatar", "default"])
                or any(p.name in ["header", "nav"] for p in img.parents)
            )
            if not is_ignore:
                img_full_url = urljoin(base_url, src)
                try:
                    img_res = sess.get(img_full_url, timeout=6)
                    if img_res.status_code == 200 and len(img_res.content) > 300:
                        ctype = img_res.headers.get("Content-Type") or "image/jpeg"
                        if "image" not in ctype:
                            ctype = "image/jpeg"
                        b64_bytes = base64.b64encode(img_res.content).decode("ascii")
                        return f"data:{ctype};base64,{b64_bytes}"
                except Exception:
                    continue
        return None

    def _extract_kv_details(self, soup):
        details = []
        seen = set()

        def add_pair(k, v):
            kc = _clean_text(k).rstrip(":")
            vc = _clean_text(v)
            if not kc or not vc or len(kc) > 45 or len(vc) > 220:
                return
            if re.search(r"(password|_csrf|csrf|token|submit)", kc, re.I):
                return
            # Reject pure numbers, currency amounts, percentages, or dates as keys
            if re.fullmatch(r"[\d₹$.,%/\-\s]+", kc):
                return
            kl = kc.lower()
            if kl not in seen:
                seen.add(kl)
                details.append((kc, vc))

        if not soup:
            return details

        # 1. UMS .form-section / .kv / .label + sibling blocks
        for lbl_el in soup.select(".label, .kv-k, .field-label"):
            if lbl_el.find_parent(["nav", "aside", "table", "thead"]):
                continue
            lbl = _clean_text(lbl_el.get_text(" ", strip=True))
            sib = lbl_el.find_next_sibling()
            if sib:
                val = sib.get("value") if sib.name in ("input", "select", "textarea") else sib.get_text(" ", strip=True)
                add_pair(lbl, val or "")

        # 2. div.row key-value pairs (left column has <b>)
        for r in soup.find_all("div", class_="row"):
            b = r.find("b")
            if b:
                lbl = b.get_text(strip=True).rstrip(":")
                right = r.find("div", class_=re.compile(r"col-md-7|col-sm-7|col-7"))
                val = right.get_text(" ", strip=True) if right else r.get_text(" ", strip=True).replace(b.get_text(strip=True), "").strip()
                add_pair(lbl, val)

        # 3. <dl> <dt>/<dd> pairs
        for dt, dd in zip(soup.find_all("dt"), soup.find_all("dd")):
            add_pair(dt.get_text(strip=True), dd.get_text(" ", strip=True))

        # 4. <table> key-value rows ONLY (strictly skip multi-column data tables)
        for tbl in soup.find_all("table"):
            if tbl.find("thead"):
                continue
            trs = tbl.find_all("tr")
            if not trs:
                continue
            first_ths = trs[0].find_all("th")
            if len(first_ths) >= 3:
                continue
            for tr in trs:
                tags = tr.find_all(["th", "td"])
                cells = [_clean_text(td.get_text(" ", strip=True)) for td in tags if _clean_text(td.get_text(" ", strip=True))]
                if len(cells) == 2 and len(tags) == 2:
                    add_pair(cells[0], cells[1])
                elif len(tags) == 4 and tags[0].name == "th" and tags[2].name == "th":
                    add_pair(tags[0].get_text(" ", strip=True), tags[1].get_text(" ", strip=True))
                    add_pair(tags[2].get_text(" ", strip=True), tags[3].get_text(" ", strip=True))

        # 5. <label> / input or sibling pairs
        for lbl_el in soup.find_all("label"):
            if lbl_el.find_parent(["nav", "aside"]):
                continue
            lbl = _clean_text(lbl_el.get_text(" ", strip=True))
            val = ""
            for_id = lbl_el.get("for")
            target = soup.find(id=for_id) if for_id else None
            if target and target.name in ("input", "select", "textarea"):
                val = (target.get("value") or target.get_text(" ", strip=True) or "").strip()
            else:
                sib = lbl_el.find_next_sibling()
                if sib:
                    val = sib.get_text(" ", strip=True)
            add_pair(lbl, val)

        return details

    def _extract_structured_page(self, soup, fallback_title: str, page_url: str, section_name: str = ""):
        """Extract ALL structured content from a student portal page (UMS or LMS)."""
        if not soup:
            return None

        # Page title
        title_el = soup.select_one(".page-title, main h1, .content h1, h1, h2")
        title = _strip_leading_emoji(_clean_text(title_el.get_text(" ", strip=True))) if title_el else _strip_leading_emoji(fallback_title)
        if not title or len(title) > 70:
            title = _strip_leading_emoji(fallback_title)

        # Stats (.stat and .kpi cards from umsagc.in)
        stats = []
        seen_stats = set()
        for st in soup.select(".stat, .kpi-card"):
            k_el = st.select_one(".stat-k, .kpi-label")
            v_el = st.select_one(".stat-v, .kpi-value")
            sub_el = st.select_one(".stat-sub")
            lbl = _clean_text(k_el.get_text(" ", strip=True)) if k_el else ""
            val = _clean_text(v_el.get_text(" ", strip=True)) if v_el else ""
            sub = _clean_text(sub_el.get_text(" ", strip=True)) if sub_el else ""
            if lbl and val and lbl.lower() not in seen_stats:
                seen_stats.add(lbl.lower())
                stats.append({"label": lbl, "value": val, "sub": sub})

        # Details (key-value bio/info pairs)
        content_root = soup.select_one(".content, main, #main-content") or soup
        details = self._extract_kv_details(content_root)

        # Tables (with nearest heading/tile title)
        tables = []
        for t in content_root.find_all("table"):
            all_rows = []
            for tr in t.find_all("tr"):
                cols = [_clean_text(c.get_text(" ", strip=True)) for c in tr.find_all(["th", "td"])]
                if any(cols):
                    all_rows.append(cols)
            if not all_rows:
                continue

            # Determine header vs data rows
            headers = []
            data_rows = all_rows
            first_tr = t.find("tr")
            if first_tr and (first_tr.find("th") or len(all_rows) > 1):
                headers = all_rows[0]
                data_rows = all_rows[1:]
            if not data_rows:
                continue

            # Skip pure 2-col key-value tables already captured as profile details if very small and no thead
            t_title = ""
            tile = t.find_parent(class_=re.compile(r"\btile\b|\bcard\b"))
            if tile:
                th_el = tile.select_one(".tile-head-title, h2, h3, h4, .card-title")
                if th_el:
                    t_title = _clean_text(th_el.get_text(" ", strip=True))
            if not t_title:
                prev_h = t.find_previous(["h2", "h3", "h4"])
                if prev_h:
                    t_title = _clean_text(prev_h.get_text(" ", strip=True))

            tables.append({
                "title": t_title or title,
                "headers": headers,
                "rows": data_rows
            })

        # Items (.activity-item, .flash, .notice, .assignment, table-less .tile cards)
        items = []
        seen_items = set()

        def push_item(it_title, meta="", status="", date_val=""):
            tc = _clean_text(it_title)
            if not tc or len(tc) < 4 or tc.lower() in seen_items:
                return
            seen_items.add(tc.lower())
            items.append({
                "title": tc[:180],
                "meta": _clean_text(meta)[:180],
                "status": _clean_text(status)[:40],
                "date": date_val or normalize_date_str(f"{tc} {meta}") or ""
            })

        for act in content_root.select(".activity-item"):
            at = act.select_one(".activity-title")
            am = act.select_one(".hint, .muted, .activity-sub, small")
            pill = act.select_one(".pill")
            push_item(
                at.get_text(" ", strip=True) if at else act.get_text(" ", strip=True),
                am.get_text(" ", strip=True) if am else "",
                pill.get_text(" ", strip=True) if pill else ""
            )

        for fl in content_root.select(".flash, .notice, .assignment"):
            pill = fl.select_one(".pill")
            push_item(fl.get_text(" ", strip=True), "", pill.get_text(" ", strip=True) if pill else "")

        # Actionable downloadable/resource links
        links = []
        seen_links = set()
        for a in content_root.find_all("a", href=True):
            if a.find_parent(["nav", "aside", ".side", ".topbar"]):
                continue
            href = (a.get("href") or "").strip()
            if not href or href.startswith("#") or href.startswith("javascript"):
                continue
            full_u, _ = urldefrag(urljoin(page_url, href))
            lbl = _clean_text(a.get_text(" ", strip=True))
            if not lbl or len(lbl) > 80:
                continue
            low_u = full_u.lower()
            if any(tok in low_u for tok in SKIP_HREF_TOKENS):
                continue
            is_resource = (
                low_u.endswith(BINARY_EXTS)
                or any(k in f"{lbl} {href}".lower() for k in ["download", "receipt", "challan", "pdf", "view", "syllabus", "admit", "attachment", "submit"])
            )
            if is_resource and full_u not in seen_links:
                seen_links.add(full_u)
                final_lbl = _strip_leading_emoji(lbl)
                # Enrich generic labels ("Download", "View", "Receipt") using sibling table row cells
                if final_lbl.lower() in ("download", "view", "open", "receipt", "pdf"):
                    tr = a.find_parent("tr")
                    if tr:
                        link_td = a.find_parent(["td", "th"])
                        parts = []
                        for td in tr.find_all(["td", "th"]):
                            if td is link_td:
                                continue
                            ct = _clean_text(td.get_text(" ", strip=True))
                            if not ct or ct.upper() in ("ONLINE", "OFFLINE", "CASH"):
                                continue
                            if re.fullmatch(r"\d{1,2}", ct):
                                parts.append(f"Sem {ct}")
                            else:
                                parts.append(ct)
                        if parts:
                            # Prefer Receipt No / Sem / Amount over raw date if lengthy
                            candidate = " · ".join(parts[:3])
                            final_lbl = candidate[:78].rstrip(" ·")
                links.append({"label": final_lbl, "url": full_u})
                if len(links) >= 15:
                    break

        category = _classify_module(fallback_title, page_url, title)
        return {
            "slug": _slugify(fallback_title or title),
            "title": title,
            "section": section_name or "Portal",
            "category": category,
            "url": page_url,
            "stats": stats,
            "details": details,
            "tables": tables,
            "items": items[:25],
            "links": links
        }

    def _parse_result_soup(self, s, code, sem_name):
        tables = []
        extracted_grades = []
        weighted_points = 0.0
        total_credits = 0.0
        has_reappear = False
        reappear_subjects = []
        portal_sgpa = None
        portal_status = None

        for table in s.find_all("table"):
            rows = []
            for tr in table.find_all("tr"):
                cols = [_clean_text(td.get_text(" ", strip=True)) for td in tr.find_all(["th", "td"])]
                if not cols:
                    continue
                rows.append(cols)
                row_str = " ".join(cols)

                sgpa_m = re.search(r"SGPA\s*[:\|]?\s*([0-9]+(?:\.[0-9]+)?)", row_str, re.I)
                if sgpa_m:
                    try:
                        portal_sgpa = float(sgpa_m.group(1))
                    except Exception:
                        pass

                status_m = re.search(r"Result\s*Status\s*[:\|]?\s*([A-Za-z\s\-]+)", row_str, re.I)
                if status_m:
                    portal_status = status_m.group(1).strip()
                    if any(k in portal_status.lower() for k in ["re-appear", "reappear", "fail", "compartment", "backlog"]):
                        has_reappear = True

                if len(cols) >= 4 and cols[0].isdigit():
                    subj_name = cols[1]
                    creds = 1.0
                    grade_col = cols[-1]
                    for c in cols[2:]:
                        try:
                            v = float(c)
                            if 0 < v <= 10:
                                creds = v
                                break
                        except Exception:
                            pass

                    grade_clean = grade_col.split("(")[0].strip().upper()
                    pt = GRADE_POINTS.get(grade_clean, None)
                    if pt is not None:
                        weighted_points += creds * pt
                        total_credits += creds
                        extracted_grades.append(pt)
                        if pt == 0 or any(k in grade_col.upper() for k in ["NAF", "RA", "FAIL", "AB"]):
                            has_reappear = True
                            reappear_subjects.append(subj_name)
                else:
                    for c in cols:
                        c_up = c.upper()
                        if c_up in GRADE_POINTS:
                            extracted_grades.append(GRADE_POINTS[c_up])
                    row_up = row_str.upper()
                    if any(re.search(rf"\b{re.escape(k)}\b", row_up) for k in ["REAPPEAR", "RE-APPEAR", "FAIL", "COMPARTMENT", "BACKLOG"]):
                        has_reappear = True

            if rows:
                tables.append(rows)

        calc_sgpa = (
            round(weighted_points / total_credits, 2)
            if total_credits > 0
            else (round(sum(extracted_grades) / len(extracted_grades), 2) if extracted_grades else 0.0)
        )
        final_sgpa = portal_sgpa if (portal_sgpa is not None and portal_sgpa > 0) else calc_sgpa
        status = (
            "RE-APPEAR"
            if has_reappear
            else ("PASSED" if ((portal_status or "").lower().startswith("pass") or final_sgpa > 0) else "PUBLISHED")
        )

        return {
            "code": str(code),
            "semester": sem_name,
            "tables": tables,
            "sgpa": final_sgpa,
            "has_reappear": has_reappear,
            "reappear_subjects": list(dict.fromkeys(reappear_subjects)),
            "status": status
        }

    # ==================== AGC LMS SCRAPERS ====================

    def get_student_profile(self, dash_soup):
        try:
            candidate_urls = [
                "https://agclms.in/DashBoardStudent/Detail",
                "https://agclms.in/DashBoardStudent/StudentProfile",
                "https://agclms.in/DashBoardStudent/Profile"
            ]
            if dash_soup:
                for a in dash_soup.find_all("a"):
                    txt = a.get_text(" ", strip=True).lower()
                    href = a.get("href", "")
                    onclick = a.get("onclick", "")
                    if any(k in txt for k in ["profile", "bio", "student info", "personal", "detail"]) or any(k in href.lower() for k in ["detail", "profile", "studentinfo", "biodata"]):
                        if href and not href.startswith("#") and not href.startswith("javascript"):
                            candidate_urls.insert(0, urljoin(DASHBOARD_URL + "/", href))
                        elif onclick:
                            m = re.search(r"['\"]([^'\"]*(?:profile|detail)[^'\"]*)['\"]", onclick, re.I)
                            if m:
                                candidate_urls.insert(0, urljoin(DASHBOARD_URL + "/", m.group(1)))

            seen_urls = set()
            clean_candidates = [u for u in candidate_urls if u and not (u in seen_urls or seen_urls.add(u))]

            p_soup = None
            active_url = DASHBOARD_URL
            for url in clean_candidates:
                try:
                    r = self.lms_session.get(url, timeout=6)
                    if r.status_code == 200 and "StudentLogin" not in r.url and len(r.text) > 400:
                        if any(k in r.text for k in ["Roll", "Student", "Class", "Course", "Father", "Mother", "Batch", "Mobile", "Email", "Enrollment", "Detail"]):
                            p_soup = BeautifulSoup(r.text, "html.parser")
                            active_url = url
                            break
                except Exception:
                    continue

            photo_url = self._extract_photo_data_uri(self.lms_session, p_soup, active_url) if p_soup else None
            details = self._extract_kv_details(p_soup) if p_soup else []

            dash_text = dash_soup.get_text(" ", strip=True) if dash_soup else ""
            existing_keys = {k.lower() for k, _ in details}

            student_name_found = None
            for k, v in details:
                if k.lower() in ("name", "student name") and v and v.strip().lower() != "student":
                    student_name_found = v.strip().title()
                    break
            if not student_name_found and dash_soup:
                student_name_found = extract_student_name(dash_soup, fallback="")
            if not student_name_found:
                student_name_found = str(self.student_id)

            if "student id" not in existing_keys and "university rollno" not in existing_keys:
                details.append(("Student Id", str(self.student_id)))

            if "faculty incharge" not in existing_keys:
                inc_match = re.search(r"Incharge\s*Name\s*:\s*([A-Za-z\s\.]+?)(?:Subjects|Session|$)", dash_text, re.I)
                if inc_match:
                    details.append(("Faculty Incharge", inc_match.group(1).strip()))

            sess_match = re.search(r"Session\s*:\s*([0-9\-\s]+)", dash_text, re.I)
            if sess_match and "batch" not in existing_keys:
                details.append(("Batch", sess_match.group(1).strip()))

            cls_match = re.search(r"(?:Class|Course)\s*:\s*([A-Za-z0-9\-\.\s]+?)(?:\||Section|Roll|$)", dash_text, re.I)
            if cls_match and "class name" not in existing_keys:
                details.append(("Class Name", cls_match.group(1).strip()))

            unique_details = []
            seen = set()
            for k, v in details:
                k_clean = k.strip().rstrip(":")
                v_clean = v.strip()
                if k_clean.lower() not in seen and v_clean:
                    seen.add(k_clean.lower())
                    unique_details.append((k_clean, v_clean))

            unique_details = [d for d in unique_details if d[0].lower() != "name"]
            unique_details.insert(0, ("Name", student_name_found))

            return {"photo_url": photo_url, "details": unique_details}
        except Exception:
            std_name = extract_student_name(dash_soup, fallback=str(self.student_id)) if dash_soup else str(self.student_id)
            return {"photo_url": None, "details": [("Name", std_name), ("Student Id", str(self.student_id))]}

    def get_exam_results(self, dash_soup=None):
        try:
            candidate_urls = [RESULTS_URL]
            if dash_soup:
                for a in dash_soup.find_all("a"):
                    txt = a.get_text(" ", strip=True).lower()
                    href = a.get("href", "")
                    if any(k in txt or k in href.lower() for k in ["result", "marksheet", "grade", "marks", "exam"]):
                        if href and not href.startswith("#") and not href.startswith("javascript"):
                            candidate_urls.insert(0, urljoin(DASHBOARD_URL + "/", href))

            seen_r_urls = set()
            clean_candidates = [u for u in candidate_urls if u and not (u in seen_r_urls or seen_r_urls.add(u))]

            res = None
            active_results_url = RESULTS_URL
            for url in clean_candidates:
                try:
                    r = self.lms_session.get(url, timeout=6)
                    if r.status_code == 200 and "StudentLogin" not in r.url and len(r.text) > 400:
                        s = BeautifulSoup(r.text, "html.parser")
                        select = s.find("select", {"name": re.compile(r"ClassCode|Semester|Sem|Course", re.I)}) or s.find("select")
                        if select:
                            res = r
                            active_results_url = url
                            break
                except Exception:
                    continue

            if not res:
                return []

            soup = BeautifulSoup(res.text, "html.parser")
            select = soup.find("select", {"name": re.compile(r"ClassCode|Semester|Sem|Course", re.I)}) or soup.find("select")
            if not select:
                return []

            form = soup.find("form")
            form_action = urljoin(active_results_url, form["action"]) if (form and form.get("action")) else active_results_url
            base_hidden = {}
            if form:
                for inp in form.find_all("input"):
                    if (inp.get("type") or "").lower() == "hidden" and inp.get("name"):
                        base_hidden[inp["name"]] = inp.get("value", "")

            param_name = select.get("name", "ClassCode")
            options = []
            for opt in select.find_all("option"):
                val = opt.get("value", "").strip()
                label = opt.get_text(strip=True)
                if val and val not in ("-1", "0", "") and not label.lower().startswith("select"):
                    options.append((val, label))

            def fetch_single_sem(item):
                code, sem_name = item
                sem_url = f"{active_results_url}?{param_name}={code}"
                try:
                    r = self.lms_session.get(sem_url, timeout=7)
                    s = BeautifulSoup(r.text, "html.parser")
                    parsed = self._parse_result_soup(s, code, sem_name)
                    if not parsed["tables"] and form:
                        post_data = dict(base_hidden)
                        post_data[param_name] = code
                        rp = self.lms_session.post(form_action, data=post_data, timeout=7)
                        sp = BeautifulSoup(rp.text, "html.parser")
                        parsed_post = self._parse_result_soup(sp, code, sem_name)
                        if parsed_post["tables"]:
                            return parsed_post
                    return parsed
                except Exception:
                    return {
                        "code": str(code),
                        "semester": sem_name,
                        "tables": [],
                        "sgpa": 0.0,
                        "has_reappear": False,
                        "reappear_subjects": [],
                        "status": "UNAVAILABLE"
                    }

            with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
                return list(executor.map(fetch_single_sem, options))
        except Exception:
            return []

    def get_fees(self, dash_soup):
        try:
            candidate_urls = []
            if dash_soup:
                for a in dash_soup.find_all("a"):
                    href = a.get("href", "")
                    txt = a.get_text(strip=True).lower()
                    if any(k in txt or k in href.lower() for k in ["fee", "dues", "ledger", "receipt"]):
                        if href and not href.startswith("#") and not href.startswith("javascript"):
                            candidate_urls.append(urljoin(DASHBOARD_URL + "/", href))

            candidate_urls.extend([
                "https://agclms.in/DashBoardStudent/StudentFeeDetails",
                "https://agclms.in/DashBoardStudent/FeeDetails"
            ])

            seen_fee_urls = set()
            fee_tables = []
            for f_url in candidate_urls:
                if not f_url or f_url in seen_fee_urls:
                    continue
                seen_fee_urls.add(f_url)
                try:
                    r = self.lms_session.get(f_url, timeout=5)
                    if r.status_code == 200 and "StudentLogin" not in r.url and len(r.text) > 400:
                        s = BeautifulSoup(r.text, "html.parser")
                        for table in s.find_all("table"):
                            rows = []
                            for tr in table.find_all("tr"):
                                cols = [_clean_text(td.get_text(" ", strip=True)) for td in tr.find_all(["th", "td"])]
                                if cols:
                                    rows.append(cols)
                            if rows:
                                fee_tables.append(rows)
                        if fee_tables:
                            break
                except Exception:
                    continue

            return fee_tables
        except Exception:
            return []

    def _crawl_extra_lms_modules(self, dash_soup):
        modules = []
        if not dash_soup:
            return modules
        seen = set()
        targets = []
        for a in dash_soup.find_all("a", href=True):
            href = (a.get("href") or "").strip()
            txt = _clean_text(a.get_text(" ", strip=True))
            if not href or not txt or href.startswith("#") or href.startswith("javascript"):
                continue
            full_u, _ = urldefrag(urljoin(DASHBOARD_URL + "/", href))
            if "agclms.in" not in full_u.lower() or full_u in seen:
                continue
            low_h = f"{txt} {href}".lower()
            if any(k in low_h for k in ["notice", "assignment", "timetable", "time table", "mst", "sessional", "internal", "syllabus", "circular", "schedule", "library", "hostel", "transport"]):
                if not any(tok in low_h for tok in SKIP_HREF_TOKENS) and not urlparse(full_u).path.lower().endswith(BINARY_EXTS):
                    seen.add(full_u)
                    targets.append((txt, full_u))
            if len(targets) >= 6:
                break

        def fetch_one(item):
            label, url = item
            try:
                r = self.lms_session.get(url, timeout=6)
                if r.status_code == 200 and "StudentLogin" not in r.url and len(r.text) > 250:
                    s = BeautifulSoup(r.text, "html.parser")
                    mod = self._extract_structured_page(s, label, r.url, section_name="AGC LMS")
                    if mod and (mod["tables"] or mod["items"] or mod["stats"] or mod["links"]):
                        return mod
            except Exception:
                pass
            return None

        if targets:
            with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
                for m in executor.map(fetch_one, targets):
                    if m:
                        modules.append(m)
        return modules

    # ==================== AGC UMS (umsagc.in) UNIVERSAL CRAWLER ====================

    def _discover_all_ums_links(self, dash_soup):
        """Discover EVERY navigable student module link on umsagc.in/student/dashboard.php."""
        discovered = []
        seen = set()
        if not dash_soup:
            return discovered

        dash_canon, _ = urldefrag(UMS_DASHBOARD_URL)
        seen.add(dash_canon)

        # Scan sidebar first (tracking .nav-section labels), then main dashboard content
        current_section = "Student Portal"
        side = dash_soup.select_one(".side, aside, nav")
        if side:
            for el in side.find_all(["div", "h3", "h4", "a"]):
                cls = " ".join(el.get("class") or [])
                if "nav-section" in cls or "nav-subsection" in cls:
                    sec_txt = _clean_text(el.get_text(" ", strip=True))
                    if sec_txt:
                        current_section = sec_txt
                    continue
                if el.name == "a" and el.get("href"):
                    href = (el.get("href") or "").strip()
                    if not href or href.startswith("#") or href.startswith(("javascript:", "mailto:", "tel:")):
                        continue
                    full_u, _ = urldefrag(urljoin(UMS_DASHBOARD_URL, href))
                    parsed = urlparse(full_u)
                    if "umsagc.in" not in parsed.netloc.lower():
                        continue
                    low_path = parsed.path.lower()
                    if any(tok in full_u.lower() for tok in SKIP_HREF_TOKENS):
                        continue
                    if low_path.endswith(BINARY_EXTS):
                        continue
                    if full_u in seen:
                        continue
                    label = _clean_text(el.get_text(" ", strip=True)) or parsed.path.rsplit("/", 1)[-1].replace(".php", "").replace("_", " ").title()
                    seen.add(full_u)
                    discovered.append({"label": label, "url": full_u, "section": current_section})
                    if len(discovered) >= MAX_CRAWL_PAGES:
                        return discovered

        # Fallback/additional links inside main dashboard tiles
        for a in dash_soup.find_all("a", href=True):
            href = (a.get("href") or "").strip()
            if not href or href.startswith("#") or href.startswith(("javascript:", "mailto:", "tel:")):
                continue
            full_u, _ = urldefrag(urljoin(UMS_DASHBOARD_URL, href))
            parsed = urlparse(full_u)
            if "umsagc.in" not in parsed.netloc.lower():
                continue
            low_path = parsed.path.lower()
            if "/student/" not in low_path and not low_path.endswith(".php"):
                continue
            if any(tok in full_u.lower() for tok in SKIP_HREF_TOKENS) or low_path.endswith(BINARY_EXTS):
                continue
            if full_u in seen:
                continue
            label = _clean_text(a.get_text(" ", strip=True)) or parsed.path.rsplit("/", 1)[-1].replace(".php", "").replace("_", " ").title()
            if len(label) > 60:
                continue
            seen.add(full_u)
            discovered.append({"label": label, "url": full_u, "section": "Student Portal"})
            if len(discovered) >= MAX_CRAWL_PAGES:
                break

        return discovered

    def _fetch_ums_page(self, url, timeout=6):
        try:
            r = self.ums_session.get(url, timeout=timeout, allow_redirects=True)
            if r.status_code == 200 and "login.php" not in (r.url or "").lower() and len(r.text or "") > 100:
                return BeautifulSoup(r.text, "html.parser"), r.url
        except Exception:
            pass
        return None, url

    def _parse_ums_attendance(self, soups):
        subjects = []
        seen_subjs = set()
        all_records = []
        horizontal_registers = []

        for s in soups:
            if not s:
                continue
            for table in s.find_all("table"):
                trs = table.find_all("tr")
                if not trs:
                    continue
                first_cells = [_clean_text(th.get_text(" ", strip=True)) for th in trs[0].find_all(["th", "td"])]
                if not first_cells:
                    continue
                headers = [h.lower() for h in first_cells]
                header_joined = " ".join(headers)

                # A. Horizontal transposed day-wise register (`Date → | 15 Jul | ...` / `Marked | P | A | ...`)
                if re.match(r"^date\b", headers[0]) and len(trs) >= 2:
                    marked_row = None
                    for tr_cand in trs[1:]:
                        rc = [_clean_text(c.get_text(" ", strip=True)) for c in tr_cand.find_all(["td", "th"])]
                        if rc and re.match(r"^(marked|status|att)", rc[0].lower()):
                            marked_row = rc
                            break
                    if marked_row is not None:
                        hint_txt = ""
                        prev = table.find_previous(["h3", "h4", "strong", "b"])
                        if prev:
                            hint_txt = _clean_text(prev.get_text(" ", strip=True))
                        horizontal_registers.append({
                            "dates": first_cells[1:],
                            "marks": marked_row[1:],
                            "hint": hint_txt
                        })
                        continue

                # B. Vertical date-wise table (`Date | Subject | Status`)
                is_date_table = any(k in header_joined for k in ["date", "marked"]) and any(k in header_joined for k in ["present", "absent", "status"])
                is_subj_table = (
                    any(k in header_joined for k in ["subject", "course", "paper"])
                    and any(k in header_joined for k in ["present", "attended", "held", "total", "%", "percent", "deliver"])
                )

                # Determine distinct column indices so "Attended / Held" is NEVER matched twice!
                subj_idx = next((i for i, h in enumerate(headers) if any(k in h for k in ["subject", "course", "paper"])), 0)
                type_idx = next((i for i, h in enumerate(headers) if "type" in h), None)
                planned_idx = next((i for i, h in enumerate(headers) if "planned" in h), None)
                ratio_idx = next((i for i, h in enumerate(headers) if ("/" in h and any(k in h for k in ["attend", "present", "held", "total", "deliver"])) or ("attend" in h and "held" in h)), None)
                p_idx = next((i for i, h in enumerate(headers) if i != ratio_idx and any(k in h for k in ["present", "attend"]) and "cumul" not in h and "actual" not in h and "reach" not in h), None)
                t_idx = next((i for i, h in enumerate(headers) if i != ratio_idx and i != p_idx and any(k in h for k in ["total", "held", "deliver", "conduct"]) and "planned" not in h), None)
                cum_idx = next((i for i, h in enumerate(headers) if "cumul" in h), None)
                act_idx = next((i for i, h in enumerate(headers) if "actual" in h), None)
                ese_idx = next((i for i, h in enumerate(headers) if "reach 75" in h or "ese" in h or "to reach" in h), None)
                status_idx = next((i for i, h in enumerate(headers) if "status" in h), None)

                for tr in trs[1:]:
                    cols = [_clean_text(c.get_text(" ", strip=True)) for c in tr.find_all(["td", "th"])]
                    if len(cols) < 2:
                        continue
                    row_text = " ".join(cols)
                    upper_text = row_text.upper()

                    if is_date_table and not is_subj_table:
                        d_val = normalize_date_str(row_text)
                        if d_val and ("PRESENT" in upper_text or "ABSENT" in upper_text or re.search(r"\b[PA]\b", cols[-1].upper())):
                            status = "ABSENT" if ("ABSENT" in upper_text or re.search(r"\bA\b", cols[-1].upper())) else "PRESENT"
                            subj_cand = next((c for c in cols if not normalize_date_str(c) and c.upper() not in ("PRESENT", "ABSENT", "P", "A", "L") and not c.isdigit() and len(c) > 2), "Subject")
                            all_records.append({"date": d_val, "subject": subj_cand, "status": status})
                        continue

                    if not is_subj_table and not re.search(r"\d+\s*/\s*\d+", row_text):
                        continue

                    subj_name = cols[subj_idx] if subj_idx < len(cols) else cols[0]
                    if subj_name.isdigit() and len(cols) >= 3:
                        subj_name = cols[1]
                    if not subj_name or re.search(r"^(total|overall|grand\s*total|s\.?\s*no)", subj_name, re.I):
                        continue
                    if subj_name.lower() in seen_subjs:
                        continue

                    present, total = 0, 0
                    matched_ratio = False
                    if ratio_idx is not None and ratio_idx < len(cols):
                        rm = re.search(r"(\d+)\s*/\s*(\d+)", cols[ratio_idx])
                        if rm:
                            present, total = int(rm.group(1)), int(rm.group(2))
                            matched_ratio = True
                    if not matched_ratio and p_idx is not None and t_idx is not None and p_idx < len(cols) and t_idx < len(cols):
                        pm = re.search(r"\d+", cols[p_idx])
                        tm = re.search(r"\d+", cols[t_idx])
                        if pm and tm:
                            present, total = int(pm.group()), int(tm.group())
                            matched_ratio = True
                    if not matched_ratio:
                        slash_m = re.search(r"(\d+)\s*/\s*(\d+)", row_text)
                        if slash_m:
                            present, total = int(slash_m.group(1)), int(slash_m.group(2))
                        else:
                            nums = [int(n) for n in re.findall(r"\b\d+\b", " ".join(cols[1:]))]
                            if len(nums) >= 2:
                                present, total = min(nums[0], nums[1]), max(nums[0], nums[1])

                    subject_type = cols[type_idx] if (type_idx is not None and type_idx < len(cols)) else ""
                    planned = None
                    if planned_idx is not None and planned_idx < len(cols):
                        pl_m = re.search(r"\d+", cols[planned_idx])
                        if pl_m:
                            planned = int(pl_m.group())
                    cumulative_pct = None
                    if cum_idx is not None and cum_idx < len(cols):
                        cm = re.search(r"(\d+(?:\.\d+)?)", cols[cum_idx])
                        if cm:
                            cumulative_pct = float(cm.group(1))
                    ese_note = cols[ese_idx] if (ese_idx is not None and ese_idx < len(cols)) else ""
                    portal_status = cols[status_idx] if (status_idx is not None and status_idx < len(cols)) else ""
                    is_exempt = bool(total == 0 and any(k in portal_status.lower() for k in ["not required", "nptel", "online", "exempt"]))

                    if total > 0 or is_subj_table:
                        seen_subjs.add(subj_name.lower())
                        absent = max(0, total - present)
                        subjects.append(compute_subject_stats(
                            subj_name, present, absent,
                            subject_type=subject_type,
                            planned=planned,
                            cumulative_pct=cumulative_pct,
                            portal_status=portal_status,
                            ese_note=ese_note,
                            is_exempt=is_exempt
                        ))

        # C. Map horizontal day-wise registers 1-to-1 to subjects
        if horizontal_registers and subjects:
            for idx, reg in enumerate(horizontal_registers):
                target_subj = None
                hint_low = (reg.get("hint") or "").lower()
                if hint_low:
                    for subj in subjects:
                        s_code = subj["name"].split("—")[0].strip().lower()
                        if s_code and len(s_code) >= 4 and s_code in hint_low:
                            target_subj = subj
                            break
                if target_subj is None and idx < len(subjects):
                    target_subj = subjects[idx]
                if not target_subj:
                    continue

                full_subj_name = target_subj["name"]
                for date_hdr, mark in zip(reg["dates"], reg["marks"]):
                    d_val = normalize_date_str(date_hdr) or parse_short_day_month(date_hdr)
                    mk = (mark or "").strip().upper()
                    if not d_val or not mk:
                        continue
                    if mk in ("P", "PRESENT", "OD", "L", "LEAVE", "ML"):
                        status = "PRESENT"
                    elif mk in ("A", "ABSENT"):
                        status = "ABSENT"
                    else:
                        continue
                    rec = {"date": d_val, "subject": full_subj_name, "status": status}
                    target_subj["records"].append(rec)
                    all_records.append(rec)

        return subjects, all_records

    def _parse_fee_summary(self, stats, fee_tables):
        summary = {}
        total_sum = 0.0
        paid_sum = 0.0
        due_sum = 0.0
        payable_now = None
        has_sem_rows = False
        due_date = ""

        # 1. Explicit stats cards (if any)
        for st in (stats or []):
            lbl = (st.get("label") or "").lower()
            val = st.get("value") or ""
            if any(bad in lbl for bad in ["assignment", "task", "notice", "lecture", "class", "attendance", "subject", "book", "submission"]):
                continue
            if any(k in lbl for k in ["total fee", "payable", "demand"]) and "total" not in summary:
                summary["total"] = val
            elif any(k in lbl for k in ["paid", "fee paid"]) and "paid" not in summary:
                summary["paid"] = val
            elif any(k in lbl for k in ["balance", "due", "outstanding", "fee pending", "pending fee"]) and "balance" not in summary:
                summary["balance"] = val

        # 2. Sum ALL 2-column semester fee cards (`Semester Fee | Paid | Due | Payable Now`)
        for tbl in (fee_tables or []):
            if not tbl:
                continue
            is_two_col = all(isinstance(r, list) and len(r) == 2 for r in tbl)
            if not is_two_col:
                continue
            tbl_has_sem = False
            tbl_due = None
            for r in tbl:
                lbl = str(r[0] or "").strip()
                lbl_l = lbl.lower()
                amt = _parse_inr_amount(r[1])
                if amt is None:
                    continue
                if "semester fee" in lbl_l or ("total fee" in lbl_l):
                    total_sum += amt
                    tbl_has_sem = True
                elif "paid" in lbl_l:
                    paid_sum += amt
                    tbl_has_sem = True
                elif "payable now" in lbl_l:
                    payable_now = amt if payable_now is None else max(payable_now, amt)
                elif "due" in lbl_l:
                    tbl_due = amt if tbl_due is None else tbl_due
                    dm = normalize_date_str(lbl)
                    if dm:
                        due_date = dm
            if tbl_has_sem:
                has_sem_rows = True
                if tbl_due is not None:
                    due_sum += tbl_due

        if has_sem_rows:
            if total_sum > 0:
                summary["total"] = _format_inr(total_sum)
            if paid_sum >= 0:
                summary["paid"] = _format_inr(paid_sum)
            final_due = max(due_sum, payable_now or 0.0)
            summary["balance"] = _format_inr(final_due)
            if due_date:
                summary["due_date"] = due_date

        return summary

    def _extract_assignments_from_modules(self, modules):
        assignments = []
        seen = set()
        for mod in modules:
            if mod.get("category") != "assignments":
                continue
            link_url = mod["links"][0]["url"] if mod.get("links") else mod.get("url", "")
            for tbl in mod.get("tables", []):
                headers = [h.lower() for h in tbl.get("headers", [])]
                t_idx = next((i for i, h in enumerate(headers) if any(k in h for k in ["title", "assignment", "topic", "task", "name"])), 0)
                s_idx = next((i for i, h in enumerate(headers) if any(k in h for k in ["subject", "course", "paper"])), None)
                d_idx = next((i for i, h in enumerate(headers) if any(k in h for k in ["due", "deadline", "date", "submit"])), None)
                st_idx = next((i for i, h in enumerate(headers) if "status" in h), None)
                m_idx = next((i for i, h in enumerate(headers) if any(k in h for k in ["mark", "score", "grade"])), None)
                for row in tbl.get("rows", []):
                    title = row[t_idx] if t_idx < len(row) else (row[0] if row else "")
                    if not title or title.lower() in seen:
                        continue
                    seen.add(title.lower())
                    assignments.append({
                        "title": title,
                        "subject": row[s_idx] if (s_idx is not None and s_idx < len(row)) else "",
                        "due_date": row[d_idx] if (d_idx is not None and d_idx < len(row)) else (normalize_date_str(" ".join(row)) or ""),
                        "status": row[st_idx] if (st_idx is not None and st_idx < len(row)) else "Assigned",
                        "marks": row[m_idx] if (m_idx is not None and m_idx < len(row)) else "",
                        "link": link_url
                    })
            for it in mod.get("items", []):
                if it["title"].lower() in seen:
                    continue
                seen.add(it["title"].lower())
                assignments.append({
                    "title": it["title"],
                    "subject": "",
                    "due_date": it.get("date", ""),
                    "status": it.get("status") or "Assigned",
                    "marks": "",
                    "link": link_url
                })
        return assignments

    def _get_ums_full_profile(self, fast_mode=False):
        dash_html = self._cached_ums_dash
        if not dash_html:
            try:
                dash_res = self.ums_session.get(UMS_DASHBOARD_URL, timeout=10, allow_redirects=True)
                if "login.php" in (dash_res.url or "").lower():
                    ok, err = self._authenticate_umsagc()
                    if not ok:
                        return None, err
                    dash_html = self._cached_ums_dash or ""
                else:
                    dash_html = dash_res.text
                    self._cached_ums_dash = dash_html
            except Exception:
                ok, err = self._authenticate_umsagc()
                if not ok:
                    return None, err
                dash_html = self._cached_ums_dash or ""

        today_str = datetime.now(IST).strftime("%d-%m-%Y")
        today_pretty = datetime.now(IST).strftime("%a, %d %b %Y")
        sync_time = datetime.now(IST).strftime("%d %b %Y, %I:%M %p")

        dash_soup = BeautifulSoup(dash_html, "html.parser")
        dash_mod = self._extract_structured_page(dash_soup, "Dashboard", UMS_DASHBOARD_URL, section_name="Overview") or {}
        dashboard_stats = dash_mod.get("stats", [])

        discovered_links = self._discover_all_ums_links(dash_soup)
        att_links = [l for l in discovered_links if _classify_module(l["label"], l["url"]) == "attendance"]

        def fetch_entry(entry):
            s, final_u = self._fetch_ums_page(entry["url"])
            if not s:
                return None
            mod = self._extract_structured_page(s, entry["label"], final_u, section_name=entry["section"])
            return (entry, s, final_u, mod)

        # In fast_mode only fetch attendance pages; in full mode crawl EVERY discovered student module
        target_entries = att_links[:2] if fast_mode else discovered_links
        crawled = []
        if target_entries:
            with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
                for res in executor.map(fetch_entry, target_entries):
                    if res:
                        crawled.append(res)

        att_soups = [dash_soup] + [s for entry, s, _, mod in crawled if (mod and mod["category"] == "attendance")]
        subject_results, all_records = self._parse_ums_attendance(att_soups)

        today_attendance = []
        seen_today = set()
        for rec in all_records:
            if rec.get("date") == today_str:
                tk = (rec.get("subject"), rec.get("status"))
                if tk not in seen_today:
                    seen_today.add(tk)
                    today_attendance.append(rec)
        latest_date, latest_records = compute_latest_records(all_records)

        student_name = extract_student_name(dash_soup, fallback=self.student_id.upper())
        base_payload = {
            "student_id": self.student_id.upper(),
            "student_name": student_name,
            "student_email": "",
            "incharge": "AGC Faculty",
            "portal_source": "umsagc",
            "portal_label": "AGC UMS (umsagc.in)",
            "today_date": today_pretty,
            "last_synced": sync_time + (" (Live)" if fast_mode else ""),
            "is_offline": False,
            "partial_load": bool(fast_mode),
            "today_attendance": today_attendance,
            "latest_attendance_date": latest_date,
            "latest_attendance_records": latest_records,
            "calendar_records": all_records,
            "subjects": subject_results,
            "results": [],
            "sgpa_trend": [],
            "cgpa": None,
            "profile": {"photo_url": None, "details": [("Name", student_name), ("University Roll No", self.student_id.upper())]},
            "fees": [],
            "fee_summary": {},
            "notices": [],
            "dashboard_stats": dashboard_stats,
            "assignments": [],
            "timetable": [],
            "internal_marks": [],
            "portal_modules": []
        }

        if fast_mode:
            return base_payload, None

        # Aggregate ALL extracted information from dashboard + every crawled module
        profile_details = []
        seen_det = set()
        photo_url = None

        def merge_details(pairs):
            for k, v in (pairs or []):
                kc, vc = _clean_text(k).rstrip(":"), _clean_text(v)
                if kc and vc and kc.lower() not in seen_det:
                    seen_det.add(kc.lower())
                    profile_details.append((kc, vc))

        results_data = []
        fee_tables = []
        fee_links = []
        seen_fee_links = set()
        fee_stats = [
            st for st in dashboard_stats
            if any(k in (st.get("label") or "").lower() for k in ["fee", "paid", "tuition", "balance", "due"])
        ]
        notices = []
        seen_notices = set()
        internal_marks = []
        timetable = []
        portal_modules = []

        def push_notice(title, meta="", date_val="", category="Notice"):
            tc = _clean_text(title)
            if not tc or len(tc) < 5 or tc.lower() in seen_notices:
                return
            seen_notices.add(tc.lower())
            notices.append({"title": tc[:180], "meta": meta or "AGC UMS", "date": date_val or normalize_date_str(tc) or "", "category": category})

        # Dashboard activity/notice items
        for it in dash_mod.get("items", []):
            push_notice(it["title"], it.get("meta") or "Dashboard", it.get("date", ""), "Activity")
        merge_details([
            (k, v) for k, v in dash_mod.get("details", [])
            if re.search(r"name|roll|reg|course|program|branch|dept|sem|batch|section|mentor|incharge|email|phone|mobile|father|mother|dob|birth|address|admission|gender|blood", k, re.I)
        ])
        photo_url = self._extract_photo_data_uri(self.ums_session, dash_soup, UMS_DASHBOARD_URL)

        for entry, s, final_u, mod in crawled:
            if not mod:
                continue
            cat = mod["category"]

            # Always preserve every non-empty module inside portal_modules for zero data loss
            if mod["stats"] or mod["details"] or mod["tables"] or mod["items"] or mod["links"]:
                portal_modules.append(mod)

            if cat == "profile":
                merge_details(mod["details"])
                if not photo_url:
                    photo_url = self._extract_photo_data_uri(self.ums_session, s, final_u)

            elif cat == "results":
                select = s.find("select", {"name": re.compile(r"sem|class|term|session", re.I)})
                if select:
                    param_name = select.get("name", "sem")
                    for opt in select.find_all("option"):
                        val = (opt.get("value") or "").strip()
                        label = _clean_text(opt.get_text(strip=True))
                        if not val or val in ("0", "-1") or label.lower().startswith("select"):
                            continue
                        sem_soup, _ = self._fetch_ums_page(f"{final_u}?{param_name}={val}")
                        if sem_soup:
                            parsed = self._parse_result_soup(sem_soup, val, label)
                            if parsed["tables"]:
                                results_data.append(parsed)
                else:
                    parsed = self._parse_result_soup(s, f"ums-{len(results_data) + 1}", mod["title"] or f"Semester {len(results_data) + 1}")
                    if parsed["tables"]:
                        results_data.append(parsed)

            elif cat == "fees":
                fee_stats.extend(mod["stats"])
                for tbl in mod["tables"]:
                    rows = ([tbl["headers"]] if tbl.get("headers") else []) + tbl.get("rows", [])
                    if rows:
                        fee_tables.append(rows)
                for lk in mod.get("links", []):
                    if lk.get("url") and lk["url"] not in seen_fee_links:
                        seen_fee_links.add(lk["url"])
                        fee_links.append(lk)

            elif cat == "internal_marks":
                internal_marks.extend(mod["tables"])

            elif cat == "timetable":
                timetable.extend(mod["tables"])

            elif cat == "notices":
                for it in mod["items"]:
                    push_notice(it["title"], it.get("meta") or mod["title"], it.get("date", ""), mod["title"])
                for tbl in mod["tables"]:
                    for row in tbl["rows"][:15]:
                        joined = " · ".join(c for c in row if c)
                        if joined:
                            push_notice(joined, mod["title"], normalize_date_str(joined) or "", "Notice")

        # Infer Class / Section from subject labels if missing (e.g. "BCA-5 A")
        if "class / section" not in seen_det and "class name" not in seen_det:
            for subj in subject_results:
                cm = re.search(r"\b([A-Z]{2,6}-?\d+\s*[A-Z]?)\s*$", subj.get("name", ""))
                if cm:
                    profile_details.append(("Class / Section", cm.group(1).strip()))
                    seen_det.add("class / section")
                    break

        # Fallback: extract profile name/email/incharge from all merged details
        for k, v in profile_details:
            if k.lower() in ("name", "student name") and v and v.lower() != "student":
                student_name = v.title()
                break
        if "university roll no" not in seen_det and "student id" not in seen_det:
            profile_details.append(("University Roll No", self.student_id.upper()))
        profile_details = [d for d in profile_details if d[0].lower() != "name"]
        profile_details.insert(0, ("Name", student_name))

        student_email = next((v for k, v in profile_details if "email" in k.lower()), "")
        incharge = next((v for k, v in profile_details if any(t in k.lower() for t in ["mentor", "incharge", "advisor"])), "AGC Faculty")

        assignments = self._extract_assignments_from_modules(portal_modules)
        fee_summary = self._parse_fee_summary(fee_stats, fee_tables)
        sgpa_trend, cgpa = build_sgpa_summary(results_data)

        base_payload.update({
            "student_name": student_name,
            "student_email": student_email,
            "incharge": incharge,
            "profile": {"photo_url": photo_url, "details": profile_details},
            "results": results_data,
            "sgpa_trend": sgpa_trend,
            "cgpa": cgpa,
            "fees": fee_tables,
            "fee_summary": fee_summary,
            "fee_links": fee_links,
            "notices": notices[:20],
            "assignments": assignments,
            "timetable": timetable,
            "internal_marks": internal_marks,
            "portal_modules": portal_modules,
            "partial_load": False,
            "synced_sections": {
                "attendance": bool(subject_results),
                "profile": len(profile_details) > 1,
                "results": bool(results_data),
                "fees": True,
                "modules": len(portal_modules)
            }
        })
        return base_payload, None

    # ==================== DUAL-PORTAL MERGE ====================

    def _merge_dual_profiles(self, ums_data: dict, lms_data: dict) -> dict:
        if not ums_data:
            return lms_data
        if not lms_data:
            return ums_data

        merged = dict(ums_data)
        merged["portal_source"] = "dual"
        merged["portal_label"] = "AGC UMS + AGC LMS"

        # Student name: prefer non-generic real name
        u_name = (ums_data.get("student_name") or "").strip()
        l_name = (lms_data.get("student_name") or "").strip()
        if (not u_name or u_name.lower() == "student" or u_name.upper() == self.student_id.upper()) and l_name and l_name.lower() != "student":
            merged["student_name"] = l_name

        # Attendance: prefer richer date-wise calendar & merge any missing subjects
        u_subjs = ums_data.get("subjects") or []
        l_subjs = lms_data.get("subjects") or []
        u_cals = ums_data.get("calendar_records") or []
        l_cals = lms_data.get("calendar_records") or []

        if len(l_subjs) > len(u_subjs):
            primary_s, secondary_s = l_subjs, u_subjs
        else:
            primary_s, secondary_s = u_subjs, l_subjs
        seen_sn = {s["name"].strip().lower() for s in primary_s}
        merged_subjects = list(primary_s) + [s for s in secondary_s if s["name"].strip().lower() not in seen_sn]
        merged["subjects"] = merged_subjects

        merged_cals = list(l_cals) if len(l_cals) >= len(u_cals) else list(u_cals)
        seen_cal = {(r.get("date"), r.get("subject"), r.get("status")) for r in merged_cals}
        for r in (u_cals if len(l_cals) >= len(u_cals) else l_cals):
            k = (r.get("date"), r.get("subject"), r.get("status"))
            if k not in seen_cal:
                seen_cal.add(k)
                merged_cals.append(r)
        merged["calendar_records"] = merged_cals

        today_str = datetime.now(IST).strftime("%d-%m-%Y")
        merged["today_attendance"] = [r for r in merged_cals if r.get("date") == today_str]
        ld, lr = compute_latest_records(merged_cals)
        merged["latest_attendance_date"] = ld
        merged["latest_attendance_records"] = lr

        # Profile details & photo
        u_prof = ums_data.get("profile") or {}
        l_prof = lms_data.get("profile") or {}
        merged_details = []
        seen_dk = set()
        for src in (u_prof.get("details") or [], l_prof.get("details") or []):
            for k, v in src:
                if k and v and k.lower() not in seen_dk:
                    seen_dk.add(k.lower())
                    merged_details.append((k, v))
        merged_details = [d for d in merged_details if d[0].lower() != "name"]
        merged_details.insert(0, ("Name", merged["student_name"]))
        merged["profile"] = {
            "photo_url": u_prof.get("photo_url") or l_prof.get("photo_url"),
            "details": merged_details
        }

        if not merged.get("student_email") and lms_data.get("student_email"):
            merged["student_email"] = lms_data["student_email"]
        if (not merged.get("incharge") or merged["incharge"] == "AGC Faculty") and lms_data.get("incharge"):
            merged["incharge"] = lms_data["incharge"]

        # Results
        u_res = ums_data.get("results") or []
        l_res = lms_data.get("results") or []
        merged_results = list(u_res if len(u_res) >= len(l_res) else l_res)
        seen_sem = {r.get("semester", "").strip().lower() for r in merged_results}
        for r in (l_res if len(u_res) >= len(l_res) else u_res):
            if r.get("semester", "").strip().lower() not in seen_sem:
                seen_sem.add(r.get("semester", "").strip().lower())
                merged_results.append(r)
        merged["results"] = merged_results
        merged["sgpa_trend"], merged["cgpa"] = build_sgpa_summary(merged_results)

        # Fees, Notices, Assignments, Timetable, Internal Marks, Stats, Modules
        merged["fees"] = (ums_data.get("fees") or []) + (lms_data.get("fees") or [])
        merged["fee_summary"] = ums_data.get("fee_summary") or lms_data.get("fee_summary") or {}
        merged["fee_links"] = (ums_data.get("fee_links") or []) + (lms_data.get("fee_links") or [])
        merged["dashboard_stats"] = (ums_data.get("dashboard_stats") or []) + (lms_data.get("dashboard_stats") or [])
        merged["assignments"] = (ums_data.get("assignments") or []) + (lms_data.get("assignments") or [])
        merged["timetable"] = (ums_data.get("timetable") or []) + (lms_data.get("timetable") or [])
        merged["internal_marks"] = (ums_data.get("internal_marks") or []) + (lms_data.get("internal_marks") or [])
        merged["notices"] = (ums_data.get("notices") or []) + (lms_data.get("notices") or [])

        seen_mod = set()
        merged_mods = []
        for m in (ums_data.get("portal_modules") or []) + (lms_data.get("portal_modules") or []):
            key = (m.get("url") or m.get("title") or "").lower()
            if key not in seen_mod:
                seen_mod.add(key)
                merged_mods.append(m)
        merged["portal_modules"] = merged_mods
        merged["partial_load"] = False
        return merged

    # ==================== PUBLIC UNIFIED API ====================

    def _get_lms_full_profile(self, fast_mode=False):
        dash_html = self._cached_lms_dash
        if not dash_html or "AttendanceReport" not in dash_html:
            try:
                dash_res = self.lms_session.get(DASHBOARD_URL, timeout=10)
                if "StudentLogin" in dash_res.url or "AttendanceReport" not in dash_res.text:
                    ok, err = self._authenticate_agclms()
                    if not ok:
                        return None, err
                    dash_html = self._cached_lms_dash or ""
                else:
                    dash_html = dash_res.text
                    self._cached_lms_dash = dash_html
            except Exception:
                ok, err = self._authenticate_agclms()
                if not ok:
                    return None, err
                dash_html = self._cached_lms_dash or ""

        today_str = datetime.now(IST).strftime("%d-%m-%Y")
        today_pretty = datetime.now(IST).strftime("%a, %d %b %Y")
        sync_time = datetime.now(IST).strftime("%d %b %Y, %I:%M %p")

        dash_soup = BeautifulSoup(dash_html, "html.parser")
        text = dash_soup.get_text(" ", strip=True)

        incharge_match = re.search(r"Incharge\s*Name\s*:\s*([A-Za-z\s\.]+?)(?:Subjects|Session|$)", text, re.I)
        incharge_name = incharge_match.group(1).strip() if incharge_match else "Faculty Incharge"
        student_name = extract_student_name(dash_soup, fallback="Student")

        subjects = []
        seen_urls = set()
        for row in dash_soup.find_all("tr"):
            link_tag = row.find("a", href=re.compile(r"AttendanceReport", re.I))
            href = link_tag["href"] if link_tag else None
            if not href:
                match = re.search(r"([/a-zA-Z0-9_]*AttendanceReport\?[^'\"\s>]+)", str(row))
                if match:
                    href = match.group(1)
            if href:
                full_url = urljoin(DASHBOARD_URL + "/", href)
                if full_url not in seen_urls:
                    seen_urls.add(full_url)
                    cols = [c.get_text(strip=True) for c in row.find_all(["td", "th"]) if c.get_text(strip=True)]
                    subject_name = cols[0] if cols else "Subject"

                    fallback_p, fallback_t = 0, 0
                    for c in cols[1:]:
                        nums = re.findall(r"\b\d+\b", c)
                        if len(nums) == 2:
                            t_cand, p_cand = int(nums[0]), int(nums[1])
                            fallback_p = min(t_cand, p_cand)
                            fallback_t = max(t_cand, p_cand)
                            break
                        elif len(nums) == 1 and "/" in c:
                            parts = c.split("/")
                            if len(parts) == 2 and parts[0].strip().isdigit() and parts[1].strip().isdigit():
                                fallback_p, fallback_t = int(parts[0]), int(parts[1])
                                break

                    subjects.append({"name": subject_name, "url": full_url, "fallback_p": fallback_p, "fallback_t": fallback_t})

        def fetch_subject(item):
            name, url = item["name"], item["url"]
            fallback_p, fallback_t = item.get("fallback_p", 0), item.get("fallback_t", 0)
            present, absent, records = fallback_p, max(0, fallback_t - fallback_p), []

            for attempt in range(2):
                try:
                    r = self.lms_session.get(url, timeout=8)
                    if "StudentLogin" in r.url:
                        self._authenticate_agclms()
                        r = self.lms_session.get(url, timeout=8)
                    if r.status_code == 200 and len(r.text) > 200:
                        s = BeautifulSoup(r.text, "html.parser")
                        scrape_p, scrape_a, scrape_records = 0, 0, []
                        for row in s.find_all("tr"):
                            row_text = row.get_text(" ", strip=True)
                            upper_text = row_text.upper()
                            date_val = normalize_date_str(row_text)
                            if "PRESENT" in upper_text:
                                scrape_p += 1
                                if date_val:
                                    scrape_records.append({"date": date_val, "subject": name, "status": "PRESENT"})
                            elif "ABSENT" in upper_text:
                                scrape_a += 1
                                if date_val:
                                    scrape_records.append({"date": date_val, "subject": name, "status": "ABSENT"})
                        if scrape_p + scrape_a > 0 or scrape_records:
                            present, absent, records = scrape_p, scrape_a, scrape_records
                        break
                except Exception:
                    if attempt == 1:
                        pass

            return compute_subject_stats(name, present, absent, records=records, fallback_p=fallback_p, fallback_t=fallback_t)

        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
            subject_results = list(executor.map(fetch_subject, subjects))

        all_records = []
        today_attendance = []
        seen_today_keys = set()
        for subj in subject_results:
            for rec in subj.get("records", []):
                all_records.append(rec)
                if rec.get("date") == today_str:
                    tk = (rec.get("subject"), rec.get("status"))
                    if tk not in seen_today_keys:
                        seen_today_keys.add(tk)
                        today_attendance.append(rec)

        latest_attendance_date, latest_attendance_records = compute_latest_records(all_records)

        if fast_mode:
            return {
                "student_id": self.student_id,
                "student_name": student_name,
                "student_email": "",
                "incharge": incharge_name,
                "portal_source": "agclms",
                "portal_label": "AGC LMS (agclms.in)",
                "today_date": today_pretty,
                "last_synced": sync_time + " (Live)",
                "is_offline": False,
                "partial_load": True,
                "today_attendance": today_attendance,
                "latest_attendance_date": latest_attendance_date,
                "latest_attendance_records": latest_attendance_records,
                "calendar_records": all_records,
                "subjects": subject_results,
                "results": [],
                "sgpa_trend": [],
                "cgpa": None,
                "profile": {"details": [("Name", student_name), ("Student Id", str(self.student_id)), ("Faculty Incharge", incharge_name)]},
                "fees": [],
                "fee_summary": {},
                "notices": [],
                "dashboard_stats": [],
                "assignments": [],
                "timetable": [],
                "internal_marks": [],
                "portal_modules": []
            }, None

        with ThreadPoolExecutor(max_workers=MAX_WORKERS) as extra_exec:
            fut_profile = extra_exec.submit(self.get_student_profile, dash_soup)
            fut_results = extra_exec.submit(self.get_exam_results, dash_soup)
            profile_data = fut_profile.result()
            results_data = fut_results.result()

        fees_data = self.get_fees(dash_soup)
        extra_modules = self._crawl_extra_lms_modules(dash_soup)
        assignments = self._extract_assignments_from_modules(extra_modules)
        timetable = [t for m in extra_modules if m["category"] == "timetable" for t in m["tables"]]
        internal_marks = [t for m in extra_modules if m["category"] == "internal_marks" for t in m["tables"]]
        notices = [
            {"title": it["title"], "meta": m["title"], "date": it.get("date", ""), "category": "Notice"}
            for m in extra_modules if m["category"] == "notices" for it in m.get("items", [])
        ]

        student_email = ""
        for k, v in profile_data.get("details", []):
            if k.lower() == "name" and v and v.strip() and v.strip().lower() != "student":
                student_name = v.strip().title()
            elif "email" in k.lower() and v:
                student_email = v.strip()

        profile_data["details"] = [d for d in profile_data.get("details", []) if d[0].lower() != "name"]
        profile_data["details"].insert(0, ("Name", student_name))
        sgpa_trend, cgpa = build_sgpa_summary(results_data)

        return {
            "student_id": self.student_id,
            "student_name": student_name,
            "student_email": student_email,
            "incharge": incharge_name,
            "portal_source": "agclms",
            "portal_label": "AGC LMS (agclms.in)",
            "today_date": today_pretty,
            "last_synced": sync_time,
            "is_offline": False,
            "partial_load": False,
            "today_attendance": today_attendance,
            "latest_attendance_date": latest_attendance_date,
            "latest_attendance_records": latest_attendance_records,
            "calendar_records": all_records,
            "subjects": subject_results,
            "results": results_data,
            "sgpa_trend": sgpa_trend,
            "cgpa": cgpa,
            "profile": profile_data,
            "fees": fees_data,
            "fee_summary": self._parse_fee_summary([], fees_data),
            "notices": notices[:20],
            "dashboard_stats": [],
            "assignments": assignments,
            "timetable": timetable,
            "internal_marks": internal_marks,
            "portal_modules": extra_modules,
            "synced_sections": {
                "attendance": bool(subject_results),
                "profile": len(profile_data.get("details", [])) > 1,
                "results": bool(results_data),
                "fees": True,
                "modules": len(extra_modules)
            }
        }, None

    def get_academic_and_profile(self, dash_soup=None):
        """Fetch full academic/profile payload via get_full_profile for consistency."""
        return self.get_full_profile(fast_mode=False)

    def get_full_profile(self, fast_mode=False):
        """Fetch normalized complete student record from UMS, LMS, or BOTH merged."""
        if not self.logged_in:
            ok, err = self.authenticate()
            if not ok:
                return None, err

        if self.active_source == "dual" or (self.ums_logged_in and self.lms_logged_in):
            with ThreadPoolExecutor(max_workers=MAX_WORKERS) as executor:
                fut_ums = executor.submit(self._get_ums_full_profile, fast_mode)
                fut_lms = executor.submit(self._get_lms_full_profile, fast_mode)
                ums_data, _ = fut_ums.result()
                lms_data, _ = fut_lms.result()
            merged = self._merge_dual_profiles(ums_data, lms_data)
            if not merged:
                return None, "Could not fetch student records from either portal."
            return merged, None

        if self.active_source == "umsagc" or self.ums_logged_in:
            return self._get_ums_full_profile(fast_mode=fast_mode)

        return self._get_lms_full_profile(fast_mode=fast_mode)
