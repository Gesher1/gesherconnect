// Netlify Serverless Function - GitHub JSON Backend
// שומר ומעדכן את data/store.json ישירות בגיטהאב בלי לחשוף סיסמאות או טוקנים בדפדפן (F12)!

const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
const GITHUB_REPO = process.env.GITHUB_REPO; // למשל: username/gesher-repo
const GITHUB_BRANCH = process.env.GITHUB_BRANCH || "main";
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || "BHHT1071.11219";
const FILE_PATH = "data/store.json";

const headers = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "no-store"
};

function sanitizeText(val, maxLen = 1000) {
  if (typeof val !== "string") return "";
  return val.trim().slice(0, maxLen);
}

function sanitizeBusiness(b) {
  return {
    id: typeof b.id === "number" ? b.id : Date.now(),
    name: sanitizeText(b.name, 150),
    owner: sanitizeText(b.owner, 120),
    email: sanitizeText(b.email, 150),
    phone: sanitizeText(b.phone, 60),
    website: sanitizeText(b.website, 250),
    logo: typeof b.logo === "string" && b.logo.startsWith("data:image/") ? b.logo.slice(0, 150000) : "",
    country: sanitizeText(b.country, 80),
    city: sanitizeText(b.city, 100),
    category: sanitizeText(b.category, 80),
    description: sanitizeText(b.description, 1500)
  };
}

function sanitizeNotice(n) {
  return {
    id: typeof n.id === "number" ? n.id : Date.now(),
    title: sanitizeText(n.title, 180),
    body: sanitizeText(n.body, 1500),
    contact: sanitizeText(n.contact, 150),
    approved: Boolean(n.approved)
  };
}

async function getGitHubFile() {
  if (!GITHUB_TOKEN || !GITHUB_REPO) {
    throw new Error("חסרים משתני סביבה GITHUB_TOKEN או GITHUB_REPO בהגדרות Netlify");
  }
  const url = `https://api.github.com/repos/${GITHUB_REPO}/contents/${FILE_PATH}?ref=${encodeURIComponent(GITHUB_BRANCH)}`;
  const res = await fetch(url, {
    headers: {
      "Authorization": `Bearer ${GITHUB_TOKEN}`,
      "Accept": "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28"
    }
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`שגיאת קריאה מגיטהאב (${res.status}): ${errText}`);
  }
  const json = await res.json();
  const decoded = Buffer.from(json.content, "base64").toString("utf-8");
  return { sha: json.sha, data: JSON.parse(decoded) };
}

async function updateGitHubFile(newData, sha, commitMessage) {
  const url = `https://api.github.com/repos/${GITHUB_REPO}/contents/${FILE_PATH}`;
  const encoded = Buffer.from(JSON.stringify(newData, null, 2), "utf-8").toString("base64");
  const res = await fetch(url, {
    method: "PUT",
    headers: {
      "Authorization": `Bearer ${GITHUB_TOKEN}`,
      "Accept": "application/vnd.github+json",
      "Content-Type": "application/json",
      "X-GitHub-Api-Version": "2022-11-28"
    },
    body: JSON.stringify({
      message: commitMessage,
      content: encoded,
      sha: sha,
      branch: GITHUB_BRANCH
    })
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`שגיאת כתיבה לגיטהאב (${res.status}): ${errText}`);
  }
  return await res.json();
}

function getPublicView(data, isAdmin) {
  if (isAdmin) {
    return data;
  }
  // מסתיר עסקים ממתינים ומודעות שלא אושרו מגולשים רגילים (גם בלשונית Network ב-F12!)
  return {
    siteLogo: data.siteLogo || "assets/logo.png",
    blurEnabled: Boolean(data.blurEnabled),
    announcement: data.announcement || "",
    categories: Array.isArray(data.categories) ? data.categories : [],
    businesses: Array.isArray(data.businesses) ? data.businesses : [],
    notices: Array.isArray(data.notices) ? data.notices.filter(n => n.approved) : []
  };
}

exports.handler = async (event) => {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers };
  }

  try {
    const adminPassHeader = event.headers["x-admin-password"] || "";
    const isAdmin = adminPassHeader !== "" && adminPassHeader === ADMIN_PASSWORD;

    if (event.httpMethod === "GET") {
      const { data } = await getGitHubFile();
      return {
        statusCode: 200,
        headers,
        body: JSON.stringify({ ok: true, isAdmin, state: getPublicView(data, isAdmin) })
      };
    }

    if (event.httpMethod === "POST") {
      const body = JSON.parse(event.body || "{}");
      const action = body.action;

      if (action === "login") {
        if (body.password === ADMIN_PASSWORD) {
          const { data } = await getGitHubFile();
          return {
            statusCode: 200,
            headers,
            body: JSON.stringify({ ok: true, state: getPublicView(data, true) })
          };
        }
        return {
          statusCode: 401,
          headers,
          body: JSON.stringify({ ok: false, error: "סיסמה שגויה" })
        };
      }

      if (action === "submit_business") {
        const { sha, data } = await getGitHubFile();
        const biz = sanitizeBusiness(body.business || {});
        if (!biz.name || !biz.owner || !biz.email || !biz.country || !biz.city || !biz.description) {
          return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: "חסרים שדות חובה" }) };
        }
        data.pending = Array.isArray(data.pending) ? data.pending : [];
        data.pending.unshift(biz);
        await updateGitHubFile(data, sha, `הצטרפות עסק חדש להמתנה: ${biz.name}`);
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({ ok: true, state: getPublicView(data, isAdmin) })
        };
      }

      if (action === "submit_notice") {
        const { sha, data } = await getGitHubFile();
        const notice = sanitizeNotice({ ...(body.notice || {}), approved: false });
        if (!notice.title || !notice.body || !notice.contact) {
          return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: "חסרים שדות חובה במודעה" }) };
        }
        data.notices = Array.isArray(data.notices) ? data.notices : [];
        data.notices.unshift(notice);
        await updateGitHubFile(data, sha, `מודעה חדשה להמתנה: ${notice.title}`);
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({ ok: true, state: getPublicView(data, isAdmin) })
        };
      }

      if (action === "admin_save") {
        if (!isAdmin) {
          return { statusCode: 403, headers, body: JSON.stringify({ ok: false, error: "אין הרשאת מנהלת" }) };
        }
        const { sha, data } = await getGitHubFile();
        const incoming = body.state || {};

        const updated = {
          siteLogo: typeof incoming.siteLogo === "string" ? incoming.siteLogo : (data.siteLogo || "assets/logo.png"),
          blurEnabled: Boolean(incoming.blurEnabled),
          announcement: sanitizeText(incoming.announcement || "", 300),
          categories: Array.isArray(incoming.categories) ? incoming.categories.map(c => sanitizeText(c, 80)).filter(Boolean) : data.categories,
          businesses: Array.isArray(incoming.businesses) ? incoming.businesses.map(sanitizeBusiness) : data.businesses,
          pending: Array.isArray(incoming.pending) ? incoming.pending.map(sanitizeBusiness) : data.pending,
          notices: Array.isArray(incoming.notices) ? incoming.notices.map(sanitizeNotice) : data.notices
        };

        await updateGitHubFile(updated, sha, "עדכון נתוני אתר דרך פאנל הניהול");
        return {
          statusCode: 200,
          headers,
          body: JSON.stringify({ ok: true, state: getPublicView(updated, true) })
        };
      }

      return { statusCode: 400, headers, body: JSON.stringify({ ok: false, error: "פעולה לא מוכרת" }) };
    }

    return { statusCode: 405, headers, body: JSON.stringify({ ok: false, error: "Method Not Allowed" }) };
  } catch (err) {
    console.error("API Error:", err);
    return {
      statusCode: 500,
      headers,
      body: JSON.stringify({ ok: false, error: err.message || "שגיאת שרת פנימית" })
    };
  }
};
