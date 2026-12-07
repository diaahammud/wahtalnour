/* ==========================================================================
   واحة النور — ملف حفظ البيانات الأونلاين والمحلي
   يدعم ربط قاعدة بيانات سحابية (Supabase REST) مع حفظ احتياطي فوري
   + إعدادات الحساب + تغيير الاسم والصورة + حالة الاتصال وآخر ظهور
   ========================================================================== */

const WAHA_CLOUD_CONFIG = {
    // يمكنك وضع بيانات مشروعك هنا لتفعيل المزامنة السحابية المباشرة عبر الدومين:
    // مثال: supabaseUrl: "https://xxxxxxxxxxxx.supabase.co", supabaseAnonKey: "eyJ..."
    supabaseUrl: "",
    supabaseAnonKey: "",
    tableName: "waha_contestants"
};

const WahaStorage = (() => {
    const KEYS = {
        users: "waha_elnour_users_v2",
        currentUser: "waha_elnour_current_user_v2",
        quizHigh: "waha_elnour_quiz_high_v1",
        verseHigh: "waha_elnour_verse_high_v1",
        deviceId: "waha_elnour_device_id_v1"
    };

    const ONLINE_WINDOW_MS = 90 * 1000; // يعتبر متصلاً إذا كان نبض النشاط خلال آخر 90 ثانية
    let heartbeatTimer = null;
    let listeners = [];

    function subscribe(fn) {
        if (typeof fn === "function") listeners.push(fn);
    }

    function notify() {
        for (const fn of listeners) {
            try {
                fn();
            } catch { }
        }
    }

    function getDeviceId() {
        try {
            let id = localStorage.getItem(KEYS.deviceId);
            if (!id) {
                id = "dev_" + Math.random().toString(36).slice(2, 11) + "_" + Date.now().toString(36);
                localStorage.setItem(KEYS.deviceId, id);
            }
            return id;
        } catch {
            return "dev_default";
        }
    }

    function hasCloudConfigured() {
        return Boolean(
            WAHA_CLOUD_CONFIG.supabaseUrl &&
            WAHA_CLOUD_CONFIG.supabaseAnonKey &&
            WAHA_CLOUD_CONFIG.supabaseUrl.startsWith("http")
        );
    }

    function cloudHeaders() {
        return {
            "Content-Type": "application/json",
            apikey: WAHA_CLOUD_CONFIG.supabaseAnonKey,
            Authorization: `Bearer ${WAHA_CLOUD_CONFIG.supabaseAnonKey}`,
            Prefer: "return=representation"
        };
    }

    async function cloudUpsertUser(user) {
        if (!hasCloudConfigured()) return false;
        try {
            const url = `${WAHA_CLOUD_CONFIG.supabaseUrl.replace(/\/+$/, "")}/rest/v1/${WAHA_CLOUD_CONFIG.tableName}?on_conflict=name`;
            const res = await fetch(url, {
                method: "POST",
                headers: {
                    ...cloudHeaders(),
                    Prefer: "resolution=merge-duplicates,return=representation"
                },
                body: JSON.stringify({
                    name: user.name,
                    password: user.password,
                    avatar: user.avatar || "",
                    quiz_high: user.quizHigh || 0,
                    verse_high: user.verseHigh || 0,
                    total_high: (user.quizHigh || 0) + (user.verseHigh || 0),
                    is_online: Boolean(user.isOnline),
                    visibility_mode: user.visibilityMode || "online",
                    last_seen: user.lastSeen || new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
            });
            return res.ok;
        } catch {
            return false;
        }
    }

    async function cloudRenameUser(oldName, updatedUser) {
        if (!hasCloudConfigured()) return false;
        try {
            const base = WAHA_CLOUD_CONFIG.supabaseUrl.replace(/\/+$/, "");
            const patchUrl = `${base}/rest/v1/${WAHA_CLOUD_CONFIG.tableName}?name=eq.${encodeURIComponent(oldName)}`;
            const res = await fetch(patchUrl, {
                method: "PATCH",
                headers: cloudHeaders(),
                body: JSON.stringify({
                    name: updatedUser.name,
                    avatar: updatedUser.avatar || "",
                    is_online: Boolean(updatedUser.isOnline),
                    visibility_mode: updatedUser.visibilityMode || "online",
                    last_seen: updatedUser.lastSeen || new Date().toISOString(),
                    updated_at: new Date().toISOString()
                })
            });
            return res.ok;
        } catch {
            return false;
        }
    }

    async function syncFromCloud() {
        if (!hasCloudConfigured()) return;
        try {
            const base = WAHA_CLOUD_CONFIG.supabaseUrl.replace(/\/+$/, "");
            const url = `${base}/rest/v1/${WAHA_CLOUD_CONFIG.tableName}?select=*`;
            const res = await fetch(url, { headers: cloudHeaders() });
            if (!res.ok) return;
            const rows = await res.json();
            if (!Array.isArray(rows)) return;

            const mapped = rows.map((r) => ({
                name: String(r.name || "").trim(),
                password: String(r.password || ""),
                avatar: String(r.avatar || ""),
                quizHigh: Number(r.quiz_high) || 0,
                verseHigh: Number(r.verse_high) || 0,
                totalHigh: (Number(r.quiz_high) || 0) + (Number(r.verse_high) || 0),
                isOnline: Boolean(r.is_online),
                visibilityMode: r.visibility_mode === "away" ? "away" : "online",
                lastSeen: r.last_seen || r.updated_at || new Date().toISOString(),
                createdAt: r.created_at || new Date().toISOString()
            }));

            saveUsers(mapped);
            notify();
        } catch { }
    }

    function readJSON(key, fallback) {
        try {
            const raw = localStorage.getItem(key);
            if (!raw) return fallback;
            const parsed = JSON.parse(raw);
            return parsed ?? fallback;
        } catch {
            return fallback;
        }
    }

    function writeJSON(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch {
            return false;
        }
    }

    function normalizeUser(u) {
        const quizHigh = Number(u.quizHigh) || 0;
        const verseHigh = Number(u.verseHigh) || 0;
        return {
            name: String(u.name || "").trim(),
            password: String(u.password || ""),
            avatar: String(u.avatar || ""),
            quizHigh,
            verseHigh,
            totalHigh: quizHigh + verseHigh,
            isOnline: Boolean(u.isOnline),
            visibilityMode: u.visibilityMode === "away" ? "away" : "online",
            lastSeen: u.lastSeen || new Date().toISOString(),
            createdAt: u.createdAt || new Date().toISOString()
        };
    }

    function getUsers() {
        const users = readJSON(KEYS.users, []);
        if (!Array.isArray(users)) return [];
        return users.map(normalizeUser).filter((u) => u.name.length > 0);
    }

    function saveUsers(users) {
        return writeJSON(KEYS.users, users.map(normalizeUser));
    }

    function getCurrentUser() {
        try {
            return localStorage.getItem(KEYS.currentUser) || "";
        } catch {
            return "";
        }
    }

    function setCurrentUser(username) {
        try {
            if (username) {
                localStorage.setItem(KEYS.currentUser, username);
            } else {
                localStorage.removeItem(KEYS.currentUser);
            }
            return true;
        } catch {
            return false;
        }
    }

    function getActiveUserProfile() {
        const name = getCurrentUser();
        if (!name) return null;
        return getUsers().find((u) => u.name === name) || null;
    }

    function computeOnlineState(user) {
        if (!user) return false;
        if (user.visibilityMode === "away") return false;
        if (!user.isOnline) return false;
        const lastMs = Date.parse(user.lastSeen || "");
        if (!Number.isFinite(lastMs)) return false;
        return Date.now() - lastMs <= ONLINE_WINDOW_MS;
    }

    function formatLastSeenArabic(isoString, isOnline) {
        if (isOnline) {
            return "متصل الآن";
        }
        const ts = Date.parse(isoString || "");
        if (!Number.isFinite(ts)) {
            return "غير متصل";
        }
        const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
        if (diffSec < 60) {
            return `آخر ظهور منذ ${diffSec} ثانية`;
        }
        const diffMin = Math.floor(diffSec / 60);
        if (diffMin < 60) {
            return `آخر ظهور منذ ${diffMin} دقيقة`;
        }
        const diffHours = Math.floor(diffMin / 60);
        if (diffHours < 24) {
            return `آخر ظهور منذ ${diffHours} ساعة`;
        }
        const diffDays = Math.floor(diffHours / 24);
        if (diffDays === 1) {
            return "آخر ظهور منذ يوم واحد";
        }
        if (diffDays < 7) {
            return `آخر ظهور منذ ${diffDays} أيام`;
        }
        try {
            return "آخر ظهور: " + new Date(ts).toLocaleDateString("ar-EG", {
                year: "numeric",
                month: "short",
                day: "numeric"
            });
        } catch {
            return "غير متصل";
        }
    }

    function touchPresence(forceOnline = true) {
        const activeName = getCurrentUser();
        if (!activeName) return null;

        const users = getUsers();
        const idx = users.findIndex((u) => u.name === activeName);
        if (idx === -1) return null;

        const nowIso = new Date().toISOString();
        const mode = users[idx].visibilityMode || "online";
        users[idx].lastSeen = nowIso;
        users[idx].isOnline = forceOnline && mode === "online";

        saveUsers(users);
        cloudUpsertUser(users[idx]);
        notify();
        return users[idx];
    }

    function registerAccount(username, password) {
        const cleanName = String(username || "").trim();
        const cleanPass = String(password || "").trim();

        if (cleanName.length < 2) {
            return { ok: false, message: "يرجى إدخال اسم مستخدم صحيح (حرفان على الأقل)." };
        }
        if (cleanPass.length < 4) {
            return { ok: false, message: "يرجى إدخال كلمة سر من 4 أحرف أو أرقام على الأقل." };
        }

        const users = getUsers();
        const exists = users.some((u) => u.name.toLowerCase() === cleanName.toLowerCase());
        if (exists) {
            return { ok: false, message: "اسم المستخدم مسجل مسبقاً، اختر «تسجيل الدخول» أو اسماً آخر." };
        }

        const nowIso = new Date().toISOString();
        const newUser = normalizeUser({
            name: cleanName,
            password: cleanPass,
            avatar: "",
            quizHigh: 0,
            verseHigh: 0,
            isOnline: true,
            visibilityMode: "online",
            lastSeen: nowIso,
            createdAt: nowIso
        });

        users.push(newUser);
        saveUsers(users);
        setCurrentUser(cleanName);
        cloudUpsertUser(newUser);
        notify();

        return { ok: true, user: newUser };
    }

    function loginAccount(username, password) {
        const cleanName = String(username || "").trim();
        const cleanPass = String(password || "").trim();

        if (cleanName.length < 2) {
            return { ok: false, message: "يرجى إدخال اسم المستخدم." };
        }
        if (cleanPass.length < 4) {
            return { ok: false, message: "يرجى إدخال كلمة السر." };
        }

        const users = getUsers();
        const user = users.find((u) => u.name.toLowerCase() === cleanName.toLowerCase());
        if (!user) {
            return { ok: false, message: "الحساب غير موجود، انتقل إلى «إنشاء حساب جديد» أولاً." };
        }
        if (user.password !== cleanPass) {
            return { ok: false, message: "كلمة السر غير صحيحة." };
        }

        setCurrentUser(user.name);
        const updated = touchPresence(true) || user;
        notify();
        return { ok: true, user: updated };
    }

    function logoutAccount() {
        const activeName = getCurrentUser();
        if (activeName) {
            const users = getUsers();
            const idx = users.findIndex((u) => u.name === activeName);
            if (idx !== -1) {
                users[idx].isOnline = false;
                users[idx].lastSeen = new Date().toISOString();
                saveUsers(users);
                cloudUpsertUser(users[idx]);
            }
        }
        setCurrentUser("");
        notify();
    }

    function updateAccountSettings({ newName, avatarDataUrl, visibilityMode }) {
        const activeName = getCurrentUser();
        if (!activeName) {
            return { ok: false, message: "يجب تسجيل الدخول أولاً لتعديل إعدادات الحساب." };
        }

        const cleanName = String(newName || "").trim();
        if (cleanName.length < 2) {
            return { ok: false, message: "يجب أن يتكون اسم المستخدم من حرفين على الأقل." };
        }

        const users = getUsers();
        const idx = users.findIndex((u) => u.name === activeName);
        if (idx === -1) {
            return { ok: false, message: "تعذر العثور على الحساب الحالي." };
        }

        const duplicate = users.some(
            (u, i) => i !== idx && u.name.toLowerCase() === cleanName.toLowerCase()
        );
        if (duplicate) {
            return { ok: false, message: "هذا الاسم مستخدم بالفعل من قِبل متسابق آخر." };
        }

        const prevName = users[idx].name;
        const mode = visibilityMode === "away" ? "away" : "online";
        const nowIso = new Date().toISOString();

        users[idx].name = cleanName;
        if (typeof avatarDataUrl === "string") {
            users[idx].avatar = avatarDataUrl;
        }
        users[idx].visibilityMode = mode;
        users[idx].lastSeen = nowIso;
        users[idx].isOnline = mode === "online";

        saveUsers(users);
        setCurrentUser(cleanName);

        if (prevName !== cleanName) {
            cloudRenameUser(prevName, users[idx]);
        } else {
            cloudUpsertUser(users[idx]);
        }

        notify();
        return { ok: true, user: users[idx] };
    }

    function saveScore(gameType, score) {
        const numericScore = Math.max(0, Number(score) || 0);

        if (gameType === "quiz") {
            const prev = parseInt(localStorage.getItem(KEYS.quizHigh) || "0", 10) || 0;
            localStorage.setItem(KEYS.quizHigh, String(Math.max(prev, numericScore)));
        } else if (gameType === "verse") {
            const prev = parseInt(localStorage.getItem(KEYS.verseHigh) || "0", 10) || 0;
            localStorage.setItem(KEYS.verseHigh, String(Math.max(prev, numericScore)));
        }

        const activeUser = getCurrentUser();
        if (!activeUser) return null;

        const users = getUsers();
        const idx = users.findIndex((u) => u.name === activeUser);
        if (idx === -1) return null;

        if (gameType === "quiz") {
            users[idx].quizHigh = Math.max(users[idx].quizHigh || 0, numericScore);
        } else if (gameType === "verse") {
            users[idx].verseHigh = Math.max(users[idx].verseHigh || 0, numericScore);
        }

        users[idx].totalHigh = (users[idx].quizHigh || 0) + (users[idx].verseHigh || 0);
        users[idx].lastSeen = new Date().toISOString();
        users[idx].isOnline = (users[idx].visibilityMode || "online") === "online";

        saveUsers(users);
        cloudUpsertUser(users[idx]);
        notify();
        return users[idx];
    }

    function getLeaderboard() {
        return getUsers()
            .map((u) => {
                const onlineNow = computeOnlineState(u);
                return {
                    name: u.name,
                    avatar: u.avatar || "",
                    quizHigh: u.quizHigh || 0,
                    verseHigh: u.verseHigh || 0,
                    totalHigh: (u.quizHigh || 0) + (u.verseHigh || 0),
                    isOnline: onlineNow,
                    visibilityMode: u.visibilityMode || "online",
                    lastSeen: u.lastSeen,
                    lastSeenText: formatLastSeenArabic(u.lastSeen, onlineNow)
                };
            })
            .sort(
                (a, b) =>
                    b.totalHigh - a.totalHigh ||
                    Number(b.isOnline) - Number(a.isOnline) ||
                    a.name.localeCompare(b.name, "ar")
            );
    }

    function startPresenceEngine() {
        if (heartbeatTimer) clearInterval(heartbeatTimer);

        if (getCurrentUser()) {
            touchPresence(true);
        }
        syncFromCloud();

        heartbeatTimer = setInterval(() => {
            if (document.hidden) return;
            if (getCurrentUser()) {
                touchPresence(true);
            } else {
                notify();
            }
        }, 25000);

        document.addEventListener("visibilitychange", () => {
            if (!getCurrentUser()) {
                notify();
                return;
            }
            if (document.hidden) {
                const users = getUsers();
                const idx = users.findIndex((u) => u.name === getCurrentUser());
                if (idx !== -1) {
                    users[idx].lastSeen = new Date().toISOString();
                    users[idx].isOnline = false;
                    saveUsers(users);
                    cloudUpsertUser(users[idx]);
                    notify();
                }
            } else {
                touchPresence(true);
            }
        });

        window.addEventListener("beforeunload", () => {
            const activeName = getCurrentUser();
            if (!activeName) return;
            const users = getUsers();
            const idx = users.findIndex((u) => u.name === activeName);
            if (idx !== -1) {
                users[idx].lastSeen = new Date().toISOString();
                users[idx].isOnline = false;
                saveUsers(users);
            }
        });
    }

    return {
        getDeviceId,
        hasCloudConfigured,
        syncFromCloud,
        getUsers,
        saveUsers,
        getCurrentUser,
        setCurrentUser,
        getActiveUserProfile,
        computeOnlineState,
        formatLastSeenArabic,
        touchPresence,
        registerAccount,
        loginAccount,
        logoutAccount,
        updateAccountSettings,
        saveScore,
        getLeaderboard,
        startPresenceEngine,
        subscribe
    };
})();