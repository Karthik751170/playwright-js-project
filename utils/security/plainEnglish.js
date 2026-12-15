/**
 * plainEnglish.js
 * Plain-English explanations for every security control in the custom suite and for the
 * OWASP ZAP alerts we commonly see. Used by FriendlyReport.js so a non-technical reader
 * can understand each result without knowing the jargon.
 *
 * Each entry:
 *   title     short everyday name for the check / problem
 *   category  one of CATEGORIES (groups results in the report)
 *   passed    one sentence shown when the check passed ("what this means for you")
 *   what      what we found, in everyday words (problem case)
 *   why       why it matters to the business / users
 *   fix       what to do about it
 *   owner     who usually fixes it
 */

const CATEGORIES = {
  connection: { name: 'Secure connection', blurb: 'Is traffic between visitors and the site encrypted and protected?' },
  injection: { name: 'Hacking attempts', blurb: 'Can attackers trick the site into running their commands or code?' },
  access: { name: 'Who can see what', blurb: 'Can people reach data or pages that are not theirs?' },
  sessions: { name: 'Logins and sessions', blurb: 'Are logins, cookies and session tokens handled safely?' },
  config: { name: 'Website settings', blurb: 'Are the browser protections and server settings switched on?' },
  supply: { name: 'Third-party software', blurb: 'Do the building blocks we rely on have known security holes?' },
  abuse: { name: 'Abuse protection', blurb: 'Can someone flood the site or misuse its features at scale?' },
  secrets: { name: 'Leaked secrets', blurb: 'Are passwords or keys accidentally exposed to the public?' },
  files: { name: 'Uploads and files', blurb: 'Are sensitive files hidden and uploads handled safely?' },
  logic: { name: 'Business rules', blurb: 'Can prices, credits or roles be tampered with?' },
  info: { name: 'Good to know', blurb: 'Observations that are not problems on their own.' },
};

/* ------------------------------------------------------------------------- */
/* Custom security suite controls (scripts/fullSecuritySuite.js)              */
/* ------------------------------------------------------------------------- */
const CONTROLS = {
  'TLS-01': {
    title: 'Modern encryption on the connection', category: 'connection', owner: 'Infrastructure',
    passed: 'Visitors connect using modern, strong encryption (TLS 1.2 or 1.3).',
    what: 'The site accepts an older or weaker encryption method.',
    why: 'Old encryption can be broken, letting someone on the same network read or change what visitors send and receive.',
    fix: 'Allow only TLS 1.2 and 1.3 on the load balancer / CDN.',
  },
  'TLS-02': {
    title: 'Valid security certificate', category: 'connection', owner: 'Infrastructure',
    passed: 'The site\'s security certificate is valid and trusted, so browsers show the padlock.',
    what: 'The security certificate is invalid, expiring or not trusted.',
    why: 'Browsers will warn visitors that the site is unsafe, and connections could be intercepted.',
    fix: 'Renew or replace the certificate and turn on automatic renewal.',
  },
  'A02-HSTS': {
    title: '"Always use HTTPS" instruction (HSTS)', category: 'connection', owner: 'Infrastructure',
    passed: 'The site tells browsers to always use the secure (https) version, for a long enough period.',
    what: 'The site does not tell browsers to always use the secure version, or only for a short time.',
    why: 'On public Wi-Fi an attacker could quietly downgrade a visitor to an unencrypted connection and read their data.',
    fix: 'Send the Strict-Transport-Security header with max-age of at least one year and includeSubDomains.',
  },
  'A02-HTTPS-REDIRECT': {
    title: 'Insecure visits are moved to the secure site', category: 'connection', owner: 'Infrastructure',
    passed: 'Anyone who types http:// is automatically moved to the secure https:// site.',
    what: 'Visiting the plain http:// address does not redirect to https://.',
    why: 'Visitors could end up using an unencrypted connection without noticing.',
    fix: 'Add a permanent (301/308) redirect from http to https at the load balancer.',
  },
  'A03-SQLI-BLIND': {
    title: 'Database attack: hidden timing trick', category: 'injection', owner: 'Engineering',
    passed: 'Our attempts to make the database pause (a common hidden attack) had no effect.',
    what: 'The site\'s response slowed down when we sent a database command, which suggests it ran it.',
    why: 'Attackers can use this to quietly extract data from the database, one piece at a time.',
    fix: 'Use parameterised database queries everywhere and never build queries from user input.',
  },
  'A03-SQLI-BOOL': {
    title: 'Database attack: "always true" trick', category: 'injection', owner: 'Engineering',
    passed: 'The classic "OR 1=1" database trick was rejected and caused no errors.',
    what: 'The site behaved differently to a classic database trick, or showed a database error.',
    why: 'This can let attackers bypass logins or read data they should not see.',
    fix: 'Use parameterised queries and hide raw database errors from visitors.',
  },
  'A03-SQLI-UNION': {
    title: 'Database attack: data extraction trick', category: 'injection', owner: 'Engineering',
    passed: 'Attempts to pull extra data (like usernames and passwords) out of the database failed.',
    what: 'The site may have returned extra database data in response to our probe.',
    why: 'Attackers could copy customer data, including login details.',
    fix: 'Use parameterised queries; review the affected endpoint urgently.',
  },
  'A03-NOSQL': {
    title: 'Database attack: NoSQL operator trick', category: 'injection', owner: 'Engineering',
    passed: 'Special database operators sent in the web address were not obeyed.',
    what: 'Our probe was blocked by the firewall in front of the site rather than handled by the application itself.',
    why: 'Being blocked is good, but it means the protection depends on the firewall. If a request ever slipped past it, the app itself has not been shown to be safe.',
    fix: 'Keep the firewall rule, and also make the application reject unexpected operators like $ne and $gt in input.',
  },
  'A03-CRLF': {
    title: 'Header injection trick', category: 'injection', owner: 'Engineering',
    passed: 'We could not sneak extra instructions (like a fake cookie) into the site\'s responses.',
    what: 'The site copied hidden line breaks from the address into its response headers.',
    why: 'Attackers could plant cookies or redirect visitors by crafting a malicious link.',
    fix: 'Strip line-break characters from any input placed in response headers.',
  },
  'A01': {
    title: 'Private pages and admin areas', category: 'access', owner: 'Engineering',
    passed: 'Private pages (dashboard, settings, admin, user data) are not open to visitors who are not logged in.',
    what: 'A private page or data address responded to a visitor who was not logged in.',
    why: 'Anyone on the internet could see or use features meant only for signed-in users or admins.',
    fix: 'Require a valid login on the server for every private page and API, not only in the browser.',
  },
  'BOLA-01': {
    title: 'Seeing another customer\'s data', category: 'access', owner: 'Engineering',
    passed: 'Requests pretending to be another customer, with a forged pass, were refused.',
    what: 'A request pretending to be a different customer was not clearly refused.',
    why: 'One customer could read or change another customer\'s surveys, reports or chats: a serious privacy breach.',
    fix: 'On every request, check on the server that the item belongs to the logged-in customer.',
  },
  'CORS-01': {
    title: 'Other websites reading your data', category: 'access', owner: 'Engineering',
    passed: 'Other websites are not allowed to read your users\' data through their browsers.',
    what: 'The site allows any other website to read its responses with the visitor\'s login attached.',
    why: 'A malicious site a customer visits could silently read their account data.',
    fix: 'Only allow your own domains in Access-Control-Allow-Origin; never reflect arbitrary origins with credentials.',
  },
  'A10-SSRF': {
    title: 'Redirect and internal-network tricks', category: 'access', owner: 'Engineering',
    passed: 'The site did not follow our links to internal cloud addresses or redirect visitors to outside sites.',
    what: 'The site followed a link we supplied to an internal address, or redirected to an outside site.',
    why: 'Attackers can reach internal systems (like cloud credentials) or send visitors to phishing pages.',
    fix: 'Only allow redirects and server-side fetches to an approved list of destinations.',
  },
  'JWT-01': {
    title: 'Forged unsigned login pass', category: 'sessions', owner: 'Engineering',
    passed: 'A fake, unsigned login pass claiming to be an admin was rejected.',
    what: 'The site accepted a login pass that had no valid signature.',
    why: 'Anyone could make themselves an admin by writing their own pass.',
    fix: 'Always verify token signatures and reject the "none" algorithm.',
  },
  'JWT-02': {
    title: 'Expired login pass', category: 'sessions', owner: 'Engineering',
    passed: 'An expired login pass was refused, so old sessions cannot be reused.',
    what: 'The site accepted an expired or tampered login pass.',
    why: 'Stolen or old sessions could keep working indefinitely.',
    fix: 'Check token expiry and signature on every request.',
  },
  'A07-COOKIE': {
    title: 'Cookie safety settings', category: 'sessions', owner: 'Engineering',
    passed: 'Cookies set on the first visit use safe settings (or none are set).',
    what: 'A cookie is missing protective settings (Secure, HttpOnly or SameSite).',
    why: 'Cookies could be stolen over insecure connections or by malicious scripts.',
    fix: 'Set Secure, HttpOnly and SameSite on cookies, especially login cookies.',
  },
  'A05-CSP': {
    title: 'Content Security Policy (script protection)', category: 'config', owner: 'Engineering',
    passed: 'The site sends a Content Security Policy. (This check only confirms it exists; how strong it is, is covered by the ZAP website scan.)',
    what: 'The site has no Content Security Policy, or a weak one.',
    why: 'If an attacker manages to inject code, nothing stops the browser from running it.',
    fix: 'Add a strict Content-Security-Policy header.',
  },
  'A05-XFO': {
    title: 'Protection against fake overlays (clickjacking)', category: 'config', owner: 'Engineering',
    passed: 'Other sites cannot secretly embed your pages to trick users into clicking.',
    what: 'Your pages can be embedded inside other websites.',
    why: 'Attackers can overlay invisible buttons to trick users into clicking things they did not intend.',
    fix: 'Send X-Frame-Options: DENY or CSP frame-ancestors \'self\'.',
  },
  'A05-MIME': {
    title: 'File-type sniffing protection', category: 'config', owner: 'Engineering',
    passed: 'Browsers are told not to guess file types, which blocks a class of tricks.',
    what: 'The site does not tell browsers to stop guessing file types.',
    why: 'Browsers could treat an uploaded file as a script and run it.',
    fix: 'Send X-Content-Type-Options: nosniff on all responses.',
  },
  'A05-TRACE': {
    title: 'Debug request method (TRACE)', category: 'config', owner: 'Infrastructure',
    passed: 'The TRACE debug method is switched off.',
    what: 'The site answers the old TRACE debug method with a server error instead of cleanly refusing it.',
    why: 'Low risk on its own (nothing was echoed back), but it shows a debug feature is not fully switched off.',
    fix: 'Disable TRACE/TRACK at the load balancer so it returns 405 Method Not Allowed.',
  },
  'A05-FILE': {
    title: 'Hidden configuration files', category: 'files', owner: 'Infrastructure',
    passed: 'Sensitive files (like .env, .git and config files) cannot be downloaded from the site.',
    what: 'A sensitive file can be downloaded from the website.',
    why: 'These files often contain passwords and keys, which would give attackers direct access.',
    fix: 'Remove the file from the web server and block these paths; change any secrets it contained.',
  },
  'A09-ERR': {
    title: 'Error messages', category: 'config', owner: 'Engineering',
    passed: 'Error pages do not reveal technical details about the system.',
    what: 'Error pages show technical details such as stack traces or software versions.',
    why: 'These details help attackers plan more targeted attacks.',
    fix: 'Show a generic error page and log the details privately.',
  },
  'A03-SCA': {
    title: 'Known security holes in our test tooling\'s libraries', category: 'supply', owner: 'Engineering',
    passed: 'The libraries used by this test project have no known High or Critical security holes.',
    what: 'Some libraries used by this test project have known security holes.',
    why: 'Known holes are easy to exploit. Note: this checks the test project, not the Hercules app itself.',
    fix: 'Upgrade the affected packages (npm audit shows which).',
  },
  'SEC-01': {
    title: 'Secrets inside the website\'s code', category: 'secrets', owner: 'Engineering',
    passed: 'No passwords, API keys or private keys were found in the code the website sends to browsers.',
    what: 'A password or key was found in the code that every visitor downloads.',
    why: 'Anyone can read it and use it to access paid services or private systems.',
    fix: 'Remove it from the front-end code, revoke it immediately and issue a new one stored server-side.',
  },
  'RATE-01': {
    title: 'Protection against floods of requests', category: 'abuse', owner: 'Engineering',
    passed: 'A sudden burst of requests was handled without crashing or server errors. (This confirms stability; it does not prove a request limit exists.)',
    what: 'A burst of requests was not limited, or caused server errors.',
    why: 'Attackers could spam sign-up emails, run up AI costs or slow the site for everyone.',
    fix: 'Add per-user and per-IP rate limits on sign-up, OTP and AI endpoints.',
  },
  'BIZ-01': {
    title: 'Giving yourself admin rights', category: 'logic', owner: 'Engineering',
    passed: 'Adding "make me admin" style values to requests had no effect.',
    what: 'Extra values like isAdmin=true or plan=enterprise were accepted.',
    why: 'Users could upgrade themselves for free or gain admin powers.',
    fix: 'Only accept an explicit allow-list of fields from users; set roles and plans on the server.',
  },
  'BIZ-02': {
    title: 'Negative prices and impossible values', category: 'logic', owner: 'Engineering',
    passed: 'Negative or nonsense numbers (like a price of -99.99) were not accepted.',
    what: 'The site accepted negative or invalid numbers for prices, credits or quantities.',
    why: 'Users could get credits or money they are not entitled to.',
    fix: 'Validate all numbers on the server (type, range, sign).',
  },
  'FILE-01': {
    title: 'Very large uploads', category: 'files', owner: 'Engineering',
    passed: 'Oversized uploads are rejected, so they cannot overload the server.',
    what: 'The site accepted a very large upload.',
    why: 'Repeated large uploads can exhaust memory or storage and take the site down.',
    fix: 'Set a maximum request and upload size at the gateway and in the app.',
  },
  'FILE-02': {
    title: 'Malicious images (SVG scripts)', category: 'files', owner: 'Engineering',
    passed: 'An image with hidden script code was not executed.',
    what: 'A script hidden inside an SVG image was returned unchanged.',
    why: 'It could run in other users\' browsers and steal their sessions.',
    fix: 'Sanitise SVG uploads or serve them as downloads with a safe content type.',
  },
};
CONTROLS['A06-SCA'] = CONTROLS['A03-SCA'];

/* ------------------------------------------------------------------------- */
/* OWASP ZAP alerts (by pluginId; some by exact alert name)                  */
/* ------------------------------------------------------------------------- */
const ZAP_BY_NAME = {
  'CSP: Wildcard Directive': {
    title: 'Script protection allows "anything" in places', category: 'config', owner: 'Engineering',
    what: 'The site\'s Content Security Policy uses wildcards (*), so in some places it allows content from any website.',
    why: 'The policy is meant to limit where code and content can come from. Wildcards weaken that safety net if an attacker finds a way to inject content.',
    fix: 'Replace wildcards with the exact domains the site really needs (for example your CDN and analytics providers).',
  },
  'CSP: script-src unsafe-inline': {
    title: 'Script protection allows inline scripts', category: 'config', owner: 'Engineering',
    what: 'The policy allows scripts written directly inside the page ("unsafe-inline").',
    why: 'This is the main thing CSP is supposed to block. If an attacker injects a script, the browser would run it.',
    fix: 'Remove \'unsafe-inline\' from script-src and use nonces or hashes for the few inline scripts you need (Next.js supports nonces).',
  },
  'CSP: style-src unsafe-inline': {
    title: 'Script protection allows inline styles', category: 'config', owner: 'Engineering',
    what: 'The policy allows styles written directly inside the page ("unsafe-inline").',
    why: 'Lower risk than inline scripts, but injected styles can be used to fake page content or leak data.',
    fix: 'Move to nonces/hashes for styles where practical; this is often a later, lower-priority step.',
  },
  'CSP: Failure to Define Directive with No Fallback': {
    title: 'Script protection is missing two rules', category: 'config', owner: 'Engineering',
    what: 'The policy does not set "form-action" and "base-uri". These two rules have no default, so leaving them out means "allow anything".',
    why: 'An attacker who can inject HTML could make forms send data to their own site.',
    fix: 'Add form-action \'self\' and base-uri \'self\' to the Content-Security-Policy header. This is a quick, low-risk change.',
  },
};

const ZAP_BY_PLUGIN = {
  '10055': {
    title: 'Weakness in the script protection policy (CSP)', category: 'config', owner: 'Engineering',
    what: 'ZAP found a weakness in the site\'s Content Security Policy.',
    why: 'A weak policy gives less protection if an attacker manages to inject code.',
    fix: 'Tighten the Content-Security-Policy header as described in the technical details.',
  },
  '10038': {
    title: 'Script protection policy', category: 'config', owner: 'Engineering',
    what: 'The page has no enforced Content Security Policy (or only a test "report-only" one).',
    why: 'Without an enforced policy, injected scripts would run freely.',
    fix: 'Enforce a Content-Security-Policy header.',
    variants: {
      'Content Security Policy (CSP) Report-Only Header Found': {
        title: 'A test version of the script policy is also running', category: 'info',
        what: 'Alongside the real policy, the site sends a "report-only" policy that logs problems but does not block them.',
        why: 'Not a problem by itself. It is usually used to trial a stricter policy before switching it on.',
        fix: 'Once its reports are clean, promote it to the enforced policy. No action needed otherwise.',
      },
    },
  },
  '10010': {
    title: 'Cookie readable by page scripts', category: 'sessions', owner: 'Engineering',
    what: 'A cookie is set without the HttpOnly flag, so scripts on the page can read it.',
    why: 'If an attacker injects a script, they could read this cookie. This matters most for login cookies.',
    fix: 'Add HttpOnly to the cookie (essential for any login or session cookie).',
  },
  '10011': {
    title: 'Cookie may travel unencrypted', category: 'sessions', owner: 'Engineering',
    what: 'A cookie is set without the Secure flag, so a browser could send it over an unencrypted connection.',
    why: 'On an insecure network it could be intercepted. This matters most for login cookies.',
    fix: 'Add the Secure flag to the cookie.',
  },
  '10054': {
    title: 'Cookie missing cross-site protection', category: 'sessions', owner: 'Engineering',
    what: 'A cookie has no SameSite setting.',
    why: 'Other sites could trigger actions using the visitor\'s cookie (cross-site request forgery).',
    fix: 'Set SameSite=Lax (or Strict) on the cookie.',
  },
  '10035': {
    title: '"Always use HTTPS" instruction missing on a file', category: 'connection', owner: 'Infrastructure',
    what: 'A response did not include the "always use HTTPS" (HSTS) header.',
    why: 'Browsers might connect insecurely to that address. Lower risk when it is a single static file.',
    fix: 'Add Strict-Transport-Security to every response, including files served from the CDN or storage bucket.',
  },
  '10021': {
    title: 'File-type sniffing protection missing on a file', category: 'config', owner: 'Infrastructure',
    what: 'A response is missing the "nosniff" header that stops browsers guessing file types.',
    why: 'Browsers could misinterpret a file. Low risk for media files, more important for user uploads.',
    fix: 'Add X-Content-Type-Options: nosniff to all responses, including the CDN or storage bucket.',
  },
  '10096': {
    title: 'A date/time value is visible', category: 'info', owner: 'Infrastructure',
    what: 'A response contains a timestamp (here in a storage metadata header).',
    why: 'Usually harmless. Timestamps can occasionally help attackers guess internal details.',
    fix: 'Normally no action. Optionally strip unneeded storage metadata headers at the CDN.',
  },
  '10020': {
    title: 'Pages can be embedded by other sites', category: 'config', owner: 'Engineering',
    what: 'The page does not stop other websites from embedding it.',
    why: 'Attackers can overlay invisible buttons to trick users (clickjacking).',
    fix: 'Send CSP frame-ancestors \'self\' (or X-Frame-Options: DENY).',
  },
  '10036': {
    title: 'Server software version is visible', category: 'config', owner: 'Infrastructure',
    what: 'Responses reveal the web server software and version.',
    why: 'Helps attackers look up known weaknesses for that exact version.',
    fix: 'Remove or genericise the Server header.',
  },
  '10037': {
    title: 'Technology details are visible', category: 'config', owner: 'Infrastructure',
    what: 'Responses include an X-Powered-By header revealing the technology used.',
    why: 'Gives attackers free information for targeting.',
    fix: 'Remove the X-Powered-By header.',
  },
  '10109': {
    title: 'Modern web application detected', category: 'info', owner: 'n/a',
    what: 'ZAP noticed this is a modern, JavaScript-heavy application.',
    why: 'Not a problem. It is a note that a browser-based scan (like ours) is the right way to test it.',
    fix: 'No action needed.',
  },
  '10015': {
    title: 'Caching rules worth reviewing', category: 'info', owner: 'Engineering',
    what: 'Some responses have caching rules ZAP suggests reviewing.',
    why: 'Only matters for pages with private data, which should never be stored in shared caches.',
    fix: 'Make sure private/account pages send Cache-Control: no-store. Public pages are fine as they are.',
  },
  '10050': {
    title: 'Served from a cache', category: 'info', owner: 'n/a',
    what: 'Some files were delivered from a cache (for example the CDN).',
    why: 'Normal and good for speed, as long as no private data is cached. These were public static files.',
    fix: 'No action needed.',
  },
  '10049': {
    title: 'Content can be stored by caches', category: 'info', owner: 'Engineering',
    what: 'Some responses may be stored by shared caches.',
    why: 'Only a concern if they contain private data.',
    fix: 'Send Cache-Control: no-store on private pages.',
  },
  '10027': {
    title: 'Developer comments in page code', category: 'info', owner: 'Engineering',
    what: 'Page code contains comments that mention things like "TODO", "admin" or "password".',
    why: 'Usually harmless, but comments sometimes reveal hidden features.',
    fix: 'Review and strip comments in production builds.',
  },
  '10063': {
    title: 'Browser feature permissions not set', category: 'config', owner: 'Engineering',
    what: 'The site does not limit browser features (camera, microphone, location) with a Permissions-Policy.',
    why: 'Low risk; it is an extra layer limiting what injected code could do.',
    fix: 'Add a Permissions-Policy header disabling features the site does not use.',
  },
  '90004': {
    title: 'Cross-origin isolation headers missing', category: 'config', owner: 'Engineering',
    what: 'The site does not set cross-origin isolation headers.',
    why: 'Low risk for most sites; relevant to advanced browser side-channel attacks.',
    fix: 'Consider Cross-Origin-Opener-Policy and related headers.',
  },
  '10017': {
    title: 'Scripts loaded from other domains', category: 'supply', owner: 'Engineering',
    what: 'Pages load JavaScript from third-party domains.',
    why: 'If that provider is compromised, their script runs on your site.',
    fix: 'Keep third-party scripts to trusted providers and use Subresource Integrity where possible.',
  },
  '10098': {
    title: 'Other sites can read responses', category: 'access', owner: 'Engineering',
    what: 'A cross-domain (CORS) setting allows other sites to read responses.',
    why: 'Other websites could read data through a visitor\'s browser.',
    fix: 'Restrict Access-Control-Allow-Origin to your own domains.',
  },
  '10202': {
    title: 'Form without anti-forgery protection', category: 'sessions', owner: 'Engineering',
    what: 'A form has no anti-forgery (CSRF) token.',
    why: 'Other sites could submit the form on a logged-in user\'s behalf.',
    fix: 'Add CSRF tokens or rely on SameSite cookies plus origin checks.',
  },
  '10003': {
    title: 'Outdated JavaScript library with known holes', category: 'supply', owner: 'Engineering',
    what: 'A JavaScript library on the page has publicly known security holes.',
    why: 'Known holes are easy for attackers to exploit.',
    fix: 'Upgrade the library to a fixed version.',
  },
  '90022': {
    title: 'Technical error details shown', category: 'config', owner: 'Engineering',
    what: 'A page shows technical error messages.',
    why: 'These help attackers understand the system.',
    fix: 'Show generic errors to users and log details privately.',
  },
  '10024': {
    title: 'Sensitive data in web addresses', category: 'secrets', owner: 'Engineering',
    what: 'A web address contains what looks like sensitive information.',
    why: 'Addresses end up in browser history, logs and analytics, where data can leak.',
    fix: 'Send sensitive values in the request body or headers, not the address.',
  },
  '10062': {
    title: 'Personal information exposed', category: 'secrets', owner: 'Engineering',
    what: 'A response appears to contain personal information (for example a card number pattern).',
    why: 'Exposing personal data can break privacy law and customer trust.',
    fix: 'Check the response and remove or mask the data.',
  },
  '2': {
    title: 'Internal network address revealed', category: 'config', owner: 'Infrastructure',
    what: 'A response reveals a private (internal) IP address.',
    why: 'Gives attackers a map of the internal network.',
    fix: 'Remove internal addresses from responses.',
  },
  '10112': {
    title: 'Login session detected', category: 'info', owner: 'n/a',
    what: 'ZAP identified how the site manages login sessions.',
    why: 'Informational: it helps ZAP test logged-in areas.',
    fix: 'No action needed.',
  },
  '10104': {
    title: 'Different content for different browsers', category: 'info', owner: 'n/a',
    what: 'The site responds differently depending on the browser type.',
    why: 'Usually harmless.',
    fix: 'No action needed.',
  },
  '10110': {
    title: 'Risky JavaScript functions used', category: 'info', owner: 'Engineering',
    what: 'Page code uses JavaScript functions that can be risky if misused (like eval).',
    why: 'Only a problem if user input reaches them.',
    fix: 'Review the flagged code.',
  },
  '10031': {
    title: 'User input reflected in page attributes', category: 'injection', owner: 'Engineering',
    what: 'Text from the web address appears inside the page\'s HTML attributes.',
    why: 'Could allow script injection if not properly escaped.',
    fix: 'Escape all user input before putting it in HTML.',
  },
  '40012': {
    title: 'Script injection (reflected XSS)', category: 'injection', owner: 'Engineering',
    what: 'The site ran a script we put in a web address.',
    why: 'Attackers can send victims a link that steals their session or acts as them.',
    fix: 'Escape output and enforce a strict CSP. Fix urgently.',
  },
  '40014': {
    title: 'Script injection (stored XSS)', category: 'injection', owner: 'Engineering',
    what: 'A script we saved was later run when the page was viewed.',
    why: 'Every visitor to that page could be attacked.',
    fix: 'Sanitise stored content and escape output. Fix urgently.',
  },
  '40018': {
    title: 'Database attack (SQL injection)', category: 'injection', owner: 'Engineering',
    what: 'ZAP found signs that database commands can be injected.',
    why: 'Attackers could read or change the database.',
    fix: 'Use parameterised queries. Fix urgently.',
  },
  '90020': {
    title: 'System command injection', category: 'injection', owner: 'Engineering',
    what: 'ZAP found signs that operating-system commands can be injected.',
    why: 'Attackers could take control of the server.',
    fix: 'Never pass user input to system commands. Fix urgently.',
  },
  '6': {
    title: 'Reading files outside the website (path traversal)', category: 'files', owner: 'Engineering',
    what: 'ZAP could request files outside the intended folder.',
    why: 'Attackers could read configuration files and secrets.',
    fix: 'Validate file paths against an allow-list.',
  },
};

/* Context notes: add situational plain-English remarks based on the actual instances. */
function contextNote(pluginId, instances) {
  const params = [...new Set(instances.map(i => i.param).filter(Boolean))];
  const urls = instances.map(i => i.url || '');
  const media = urls.length && urls.every(u => /\.(webm|mp4|mov|png|jpe?g|gif|webp|svg|woff2?|ttf|ico|pdf)(\?|$)/i.test(u));
  if ((pluginId === '10010' || pluginId === '10011' || pluginId === '10054') && params.length
      && params.every(p => /automation|test/i.test(p))) {
    return `Good news: the only cookie affected is "${params.join(', ')}", the marker cookie set by our own test visit, not a login cookie. Real-world risk is very low.`;
  }
  if (media) {
    return 'Every affected address is a media or static file (for example a video), served from cloud storage or the CDN rather than the app. Risk is low, and the fix is a header setting on the bucket or CDN.';
  }
  return '';
}

function explainControl(code) {
  return CONTROLS[code] || {
    title: code, category: 'info', owner: 'Engineering',
    passed: 'This check passed.', what: 'This check found an issue.',
    why: 'See the technical details.', fix: 'See the technical details.',
  };
}

function explainZapAlert(pluginId, alertName, fallback = {}) {
  const byName = ZAP_BY_NAME[alertName];
  if (byName) return byName;
  const byPlugin = ZAP_BY_PLUGIN[String(pluginId)];
  if (byPlugin) {
    const variant = byPlugin.variants && byPlugin.variants[alertName];
    return variant ? { ...byPlugin, ...variant } : byPlugin;
  }
  return {
    title: alertName, category: 'config', owner: 'Engineering',
    what: fallback.description || 'ZAP reported this issue.',
    why: 'ZAP flags this as a potential weakness. See the technical details for its full explanation.',
    fix: fallback.solution || 'See the technical details.',
  };
}

const GLOSSARY = [
  ['Content Security Policy (CSP)', 'A rule list the site gives the browser saying which scripts and content are allowed to run. A safety net against injected code.'],
  ['HSTS', 'An instruction telling browsers "always use the secure https:// version of this site".'],
  ['Cookie flags', 'Settings on a cookie: Secure (only sent over encryption), HttpOnly (hidden from page scripts), SameSite (not sent from other sites).'],
  ['Firewall / WAF', 'A filter in front of the website that blocks obviously malicious requests before they reach the app.'],
  ['Injection', 'Tricking a website into treating typed-in text as commands (for its database, server or the browser).'],
  ['Passive scan', 'Watching normal browsing traffic for weaknesses, without sending any attacks.'],
  ['Active probe', 'Deliberately sending attack-like requests to check the site defends itself.'],
  ['OWASP ZAP', 'A widely used, free security scanner maintained by the OWASP foundation.'],
];

module.exports = { CATEGORIES, CONTROLS, explainControl, explainZapAlert, contextNote, GLOSSARY };
