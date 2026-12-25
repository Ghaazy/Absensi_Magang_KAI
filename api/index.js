const {
    createHash,
    createHmac,
    randomBytes,
    scrypt,
    timingSafeEqual
} = require("node:crypto");
const { promisify } = require("node:util");

const scryptAsync = promisify(scrypt);
const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const QR_SLOT_MS = 12 * 60 * 60 * 1000;
const PAGE_SIZE = 1000;
const MAX_LEAVE_EVIDENCE_BYTES = 3 * 1024 * 1024;
const LEAVE_EVIDENCE_BUCKET = "leave-evidence";
const DEVICE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const USER_COLUMNS = [
    "nim",
    "nama",
    "email",
    "divisi",
    "password_hash",
    "tanggal_daftar",
    "role",
    "must_change_password",
    "session_version",
    "device_id",
    "device_label"
].join(",");

function apiError(message, statusCode = 400) {
    const error = new Error(message);
    error.statusCode = statusCode;
    return error;
}

function getDeviceIdentity(body) {
    const deviceId = String(body.deviceId || "").trim();
    if (!DEVICE_ID_PATTERN.test(deviceId)) {
        throw apiError("Identitas perangkat tidak valid. Muat ulang halaman lalu coba lagi.");
    }

    const deviceLabel = String(body.deviceLabel || "")
        .replace(/[\u0000-\u001f\u007f]/g, " ")
        .trim()
        .slice(0, 80) || "Browser tidak diketahui";
    return { deviceId, deviceLabel };
}

async function bindUserDevice(account, device) {
    let current = account;
    for (let attempt = 0; attempt < 3 && !current.device_id; attempt += 1) {
        const sessionVersion = Number(current.session_version || 0);
        const updated = await updateRows("users", {
            nim: "eq." + account.nim,
            role: "eq.user",
            device_id: "is.null",
            session_version: "eq." + sessionVersion
        }, {
            device_id: device.deviceId,
            device_label: device.deviceLabel,
            session_version: sessionVersion + 1,
            updated_at: new Date().toISOString()
        });
        if (updated.length) {
            current = updated[0];
            break;
        }

        const latest = await selectRows("users", {
            select: USER_COLUMNS,
            nim: "eq." + account.nim,
            limit: "1"
        });
        current = latest[0];
        if (!current) {
            throw apiError("Akun user tidak ditemukan.", 404);
        }
        if (current.role !== "user") {
            throw apiError("Akun berubah. Silakan login kembali.", 401);
        }
        if (current.device_id && current.device_id !== device.deviceId) {
            throw apiError(
                "Akun ini sudah terikat ke perangkat lain. Hubungi admin untuk reset perangkat.",
                403
            );
        }
    }

    if (!current.device_id) {
        throw apiError("Perangkat akun sedang diperbarui. Coba login kembali.", 409);
    }
    if (current.device_id !== device.deviceId) {
        throw apiError(
            "Akun ini sudah terikat ke perangkat lain. Hubungi admin untuk reset perangkat.",
            403
        );
    }
    return current;
}

function requiredEnv(name) {
    const value = process.env[name];
    if (!value) {
        throw apiError("Konfigurasi server belum lengkap: " + name + ".", 500);
    }
    return value;
}

function assertConfiguration() {
    requiredEnv("SUPABASE_URL");
    requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
    requiredEnv("SESSION_SECRET");
    requiredEnv("QR_SECRET");
    requiredEnv("ADMIN_NIM");
    requiredEnv("ADMIN_PASSWORD");
}

function constantTimeTextEqual(left, right) {
    const leftBuffer = Buffer.from(String(left));
    const rightBuffer = Buffer.from(String(right));
    return leftBuffer.length === rightBuffer.length &&
        timingSafeEqual(leftBuffer, rightBuffer);
}

function supabaseUrl(path, query = {}) {
    const url = new URL(
        "/rest/v1/" + path,
        requiredEnv("SUPABASE_URL").replace(/\/+$/, "") + "/"
    );
    Object.entries(query).forEach(([key, value]) => {
        url.searchParams.set(key, value);
    });
    return url;
}

async function databaseRequest(path, options = {}, query = {}) {
    const key = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
    const response = await fetch(supabaseUrl(path, query), {
        ...options,
        headers: {
            apikey: key,
            Authorization: "Bearer " + key,
            "Content-Type": "application/json",
            ...(options.headers || {})
        }
    });
    const text = await response.text();
    let result = null;
    if (text) {
        try {
            result = JSON.parse(text);
        } catch {
            throw apiError("Database mengirim respons yang tidak valid.", 502);
        }
    }
    if (!response.ok) {
        const message = result && (result.message || result.error_description);
        const error = apiError(
            message || "Database gagal memproses permintaan.",
            response.status >= 500 ? 502 : 400
        );
        error.databaseCode = result && result.code;
        throw error;
    }
    return result;
}

async function selectRows(table, query = {}) {
    return databaseRequest(table, { method: "GET" }, query);
}

async function selectAllRows(table, query = {}) {
    const rows = [];
    for (let offset = 0; ; offset += PAGE_SIZE) {
        const page = await databaseRequest(table, {
            method: "GET",
            headers: {
                Range: offset + "-" + (offset + PAGE_SIZE - 1),
                "Range-Unit": "items"
            }
        }, query);
        rows.push(...page);
        if (page.length < PAGE_SIZE) {
            return rows;
        }
    }
}

async function insertRow(table, row) {
    return databaseRequest(table, {
        method: "POST",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(row)
    });
}

async function updateRows(table, query, values) {
    return databaseRequest(table, {
        method: "PATCH",
        headers: { Prefer: "return=representation" },
        body: JSON.stringify(values)
    }, query);
}

async function deleteRows(table, query) {
    return databaseRequest(table, {
        method: "DELETE",
        headers: { Prefer: "return=representation" }
    }, query);
}

async function storageRequest(path, options = {}) {
    const key = requiredEnv("SUPABASE_SERVICE_ROLE_KEY");
    const baseUrl = requiredEnv("SUPABASE_URL").replace(/\/+$/, "");
    const response = await fetch(
        baseUrl + "/storage/v1/" + path,
        {
            ...options,
            headers: {
                apikey: key,
                Authorization: "Bearer " + key,
                ...(options.headers || {})
            }
        }
    );
    const text = await response.text();
    let result = null;
    if (text) {
        try {
            result = JSON.parse(text);
        } catch {
            result = { message: text };
        }
    }
    if (!response.ok) {
        throw apiError(
            result && (result.message || result.error)
                ? result.message || result.error
                : "Penyimpanan bukti izin gagal.",
            response.status >= 500 ? 502 : 400
        );
    }
    return result;
}

function sha256Hex(value) {
    return createHash("sha256").update(value, "utf8").digest("hex");
}

async function hashPassword(password) {
    const salt = randomBytes(16).toString("hex");
    const derived = await scryptAsync(password, salt, 64);
    return "scrypt$" + salt + "$" + derived.toString("hex");
}

async function verifyPassword(password, storedHash) {
    const stored = String(storedHash || "");
    const parts = stored.split("$");

    if (parts.length === 3 && parts[0] === "scrypt") {
        if (!/^[0-9a-f]{32}$/i.test(parts[1]) || !/^[0-9a-f]{128}$/i.test(parts[2])) {
            return false;
        }
        const derived = await scryptAsync(password, parts[1], 64);
        return constantTimeTextEqual(derived.toString("hex"), parts[2]);
    }

    if (parts.length === 3 && parts[0] === "sha256") {
        if (!parts[1] || !/^[0-9a-f]{64}$/i.test(parts[2])) {
            return false;
        }
        return constantTimeTextEqual(
            "sha256$" + parts[1] + "$" + sha256Hex(parts[1] + "|" + password),
            stored
        );
    }

    // Supports accounts imported before Apps Script stored a salted hash.
    return Boolean(stored) && constantTimeTextEqual(password, stored);
}

function createSession(user, deviceId = "") {
    const payload = Buffer.from(JSON.stringify({
        nim: user.nim,
        nama: user.nama,
        role: user.role,
        deviceId,
        mustChangePassword: Boolean(user.mustChangePassword),
        sessionVersion: Number(user.sessionVersion || 0),
        exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS
    })).toString("base64url");
    const signature = createHmac("sha256", requiredEnv("SESSION_SECRET"))
        .update(payload)
        .digest("base64url");
    return payload + "." + signature;
}

function verifySession(token) {
    const parts = String(token || "").split(".");
    if (parts.length !== 2) {
        throw apiError("Sesi tidak valid. Silakan login kembali.", 401);
    }

    const expected = createHmac("sha256", requiredEnv("SESSION_SECRET"))
        .update(parts[0])
        .digest();
    let actual;
    try {
        actual = Buffer.from(parts[1], "base64url");
    } catch {
        throw apiError("Sesi tidak valid. Silakan login kembali.", 401);
    }
    if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
        throw apiError("Sesi tidak valid. Silakan login kembali.", 401);
    }

    let session;
    try {
        session = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    } catch {
        throw apiError("Sesi tidak valid. Silakan login kembali.", 401);
    }
    if (!session.nim || session.exp <= Math.floor(Date.now() / 1000)) {
        throw apiError("Sesi berakhir. Silakan login kembali.", 401);
    }
    return session;
}

async function requireSession(body) {
    const session = verifySession(body.sessionToken);
    if (
        session.role === "admin" &&
        session.nim === requiredEnv("ADMIN_NIM")
    ) {
        return session;
    }

    const rows = await selectRows("users", {
        select: "nim,session_version,role,device_id",
        nim: "eq." + session.nim,
        limit: "1"
    });
    if (
        !rows.length ||
        !["user", "admin"].includes(session.role) ||
        rows[0].role !== session.role ||
        Number(rows[0].session_version || 0) !== Number(session.sessionVersion || 0)
    ) {
        throw apiError("Sesi akun berubah. Silakan login kembali.", 401);
    }
    if (session.role === "user") {
        if (!session.deviceId) {
            throw apiError("Sesi lama berakhir. Silakan login kembali.", 401);
        }
        if (
            !constantTimeTextEqual(session.deviceId, body.deviceId || "") ||
            !constantTimeTextEqual(session.deviceId, rows[0].device_id || "")
        ) {
            throw apiError(
                "Perangkat ini tidak terdaftar untuk akun. Hubungi admin untuk reset perangkat.",
                403
            );
        }
    }
    return session;
}

async function requireAdmin(body) {
    const session = await requireSession(body);
    if (session.role !== "admin") {
        throw apiError("Akses admin diperlukan.", 403);
    }
    return session;
}

function publicUser(row) {
    return {
        nim: row.nim,
        nama: row.nama,
        email: row.email || "",
        divisi: row.divisi || "",
        tanggalDaftar: row.tanggal_daftar || "",
        role: row.role || "user",
        mustChangePassword: Boolean(row.must_change_password),
        sessionVersion: Number(row.session_version || 0)
    };
}

function formatWibDateTime(date) {
    const parts = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hourCycle: "h23"
    }).format(date);
    return parts.replace(" ", "T") + "+07:00";
}

function currentQrSlot() {
    return Math.floor((Date.now() + WIB_OFFSET_MS) / QR_SLOT_MS);
}

function qrToken(slot) {
    return sha256Hex(requiredEnv("QR_SECRET") + ":" + slot).slice(0, 16);
}

function getValidQrSlot(value) {
    const match = /^KAI-ABSEN\|(\d+)\|([0-9a-f]{16})$/.exec(
        String(value || "").trim()
    );
    const slot = currentQrSlot();
    if (
        !match ||
        Number(match[1]) !== slot ||
        !constantTimeTextEqual(match[2], qrToken(slot))
    ) {
        throw apiError("QR Code tidak valid atau sudah kedaluwarsa.");
    }
    return slot;
}

async function login(body) {
    const nim = String(body.nim || "").trim();
    const password = String(body.password || "");
    if (!nim || !password) {
        throw apiError("NIM dan Password wajib diisi.");
    }

    if (nim === requiredEnv("ADMIN_NIM")) {
        if (!constantTimeTextEqual(password, requiredEnv("ADMIN_PASSWORD"))) {
            throw apiError("NIM atau password salah.", 401);
        }
        const user = { nim, nama: "Administrator", role: "admin" };
        return {
            status: true,
            message: "Login berhasil.",
            user,
            sessionToken: createSession(user)
        };
    }

    const rows = await selectRows("users", {
        select: USER_COLUMNS,
        nim: "eq." + nim,
        limit: "1"
    });
    let account = rows[0];
    if (!account || !(await verifyPassword(password, account.password_hash))) {
        throw apiError("NIM atau password salah.", 401);
    }
    if (!["user", "admin"].includes(account.role)) {
        throw apiError("NIM atau password salah.", 401);
    }

    let deviceId = "";
    if (account.role === "user") {
        const device = getDeviceIdentity(body);
        account = await bindUserDevice(account, device);
        deviceId = device.deviceId;
    }

    if (!String(account.password_hash).startsWith("scrypt$")) {
        const upgradedHash = await hashPassword(password);
        const upgraded = await updateRows("users", {
            nim: "eq." + nim,
            password_hash: "eq." + account.password_hash
        }, {
            password_hash: upgradedHash
        });
        if (!upgraded.length) {
            throw apiError("Sandi akun berubah. Silakan login kembali.", 401);
        }
        account.password_hash = upgradedHash;
    }

    const user = publicUser(account);
    return {
        status: true,
        message: "Login berhasil.",
        user,
        sessionToken: createSession(user, deviceId),
        mustChangePassword: user.mustChangePassword
    };
}

async function register(body) {
    const device = getDeviceIdentity(body);
    const nim = String(body.nim || "").trim();
    const nama = String(body.nama || "").trim();
    const password = String(body.password || "");
    if (!nim || !nama || !password) {
        throw apiError("NIM, nama, dan password wajib diisi.");
    }
    if (nim === requiredEnv("ADMIN_NIM")) {
        throw apiError("NIM sudah terdaftar.");
    }

    try {
        await insertRow("users", {
            nim,
            nama,
            email: String(body.email || "").trim(),
            divisi: String(body.divisi || "").trim(),
            password_hash: await hashPassword(password),
            tanggal_daftar: formatWibDateTime(new Date()),
            role: "user",
            must_change_password: false,
            session_version: 0,
            device_id: device.deviceId,
            device_label: device.deviceLabel
        });
    } catch (error) {
        if (error.databaseCode === "23505") {
            throw apiError("NIM sudah terdaftar.");
        }
        throw error;
    }
    return { status: true, message: "Pendaftaran berhasil." };
}

async function listUsers(body) {
    await requireAdmin(body);
    const rows = await selectAllRows("users", {
        select: "nim,nama,email,divisi,tanggal_daftar,role,device_label",
        role: "in.(user,admin)",
        order: "tanggal_daftar.desc"
    });
    return {
        status: true,
        users: rows.filter((row) => row.nim !== requiredEnv("ADMIN_NIM")).map((row) => ({
            nim: row.nim,
            nama: row.nama,
            email: row.email || "",
            divisi: row.divisi || "",
            tanggalDaftar: row.tanggal_daftar || "",
            password: "****",
            role: row.role,
            deviceLabel: row.device_label || ""
        }))
    };
}

async function promoteUser(body) {
    await requireAdmin(body);
    const nim = String(body.nim || "").trim();
    if (!nim || nim === requiredEnv("ADMIN_NIM")) {
        throw apiError("Akun yang dipilih tidak valid.");
    }

    const accounts = await selectRows("users", {
        select: "role,session_version",
        nim: "eq." + nim,
        limit: "1"
    });
    const account = accounts[0];
    if (!account || account.role !== "user") {
        throw apiError("Akun user tidak ditemukan atau sudah menjadi admin.", 404);
    }

    const updated = await updateRows("users", {
        nim: "eq." + nim,
        role: "eq.user",
        session_version: "eq." + Number(account.session_version || 0)
    }, {
        role: "admin",
        session_version: Number(account.session_version || 0) + 1,
        updated_at: new Date().toISOString()
    });
    if (!updated.length) {
        throw apiError("Data akun berubah. Muat ulang daftar lalu coba lagi.", 409);
    }
    return {
        status: true,
        message: "Akun berhasil dijadikan admin. User harus login kembali."
    };
}

async function updateUser(body) {
    await requireAdmin(body);
    const nim = String(body.nim || "").trim();
    const nama = String(body.nama || "").trim();
    if (!nim || !nama || nim === requiredEnv("ADMIN_NIM")) {
        throw apiError("NIM dan nama user wajib diisi.");
    }
    const updated = await updateRows("users", {
        nim: "eq." + nim,
        role: "eq.user"
    }, {
        nama,
        email: String(body.email || "").trim(),
        divisi: String(body.divisi || "").trim(),
        updated_at: new Date().toISOString()
    });
    if (!updated.length) {
        throw apiError("Akun user tidak ditemukan.", 404);
    }
    return { status: true, message: "Data akun berhasil diperbarui." };
}

async function deleteUser(body) {
    await requireAdmin(body);
    const nim = String(body.nim || "").trim();
    if (!nim || nim === requiredEnv("ADMIN_NIM")) {
        throw apiError("Akun yang dipilih tidak valid.");
    }
    const deleted = await deleteRows("users", {
        nim: "eq." + nim,
        role: "eq.user"
    });
    if (!deleted.length) {
        throw apiError("Akun user tidak ditemukan.", 404);
    }
    return {
        status: true,
        message: "Akun berhasil dihapus. Riwayat absensi tetap disimpan."
    };
}

async function resetPassword(body) {
    await requireAdmin(body);
    const nim = String(body.nim || "").trim();
    if (!nim || nim === requiredEnv("ADMIN_NIM")) {
        throw apiError("Akun yang dipilih tidak valid.");
    }
    const accounts = await selectRows("users", {
        select: "session_version",
        nim: "eq." + nim,
        role: "eq.user",
        limit: "1"
    });
    if (!accounts.length) {
        throw apiError("Akun user tidak ditemukan.", 404);
    }

    const temporaryPassword = randomBytes(10).toString("hex").toUpperCase();
    const updated = await updateRows("users", {
        nim: "eq." + nim,
        role: "eq.user",
        session_version: "eq." + Number(accounts[0].session_version || 0)
    }, {
        password_hash: await hashPassword(temporaryPassword),
        must_change_password: true,
        session_version: Number(accounts[0].session_version || 0) + 1,
        updated_at: new Date().toISOString()
    });
    if (!updated.length) {
        throw apiError("Akun user tidak ditemukan.", 404);
    }
    return {
        status: true,
        message: "Sandi sementara dibuat. Salin dan sampaikan secara pribadi kepada user.",
        temporaryPassword
    };
}

async function resetUserDevice(body) {
    await requireAdmin(body);
    const nim = String(body.nim || "").trim();
    if (!nim || nim === requiredEnv("ADMIN_NIM")) {
        throw apiError("Akun yang dipilih tidak valid.");
    }

    const accounts = await selectRows("users", {
        select: "session_version",
        nim: "eq." + nim,
        role: "eq.user",
        limit: "1"
    });
    const account = accounts[0];
    if (!account) {
        throw apiError("Akun user tidak ditemukan.", 404);
    }

    const updated = await updateRows("users", {
        nim: "eq." + nim,
        role: "eq.user",
        session_version: "eq." + Number(account.session_version || 0)
    }, {
        device_id: null,
        device_label: null,
        session_version: Number(account.session_version || 0) + 1,
        updated_at: new Date().toISOString()
    });
    if (!updated.length) {
        throw apiError("Data akun berubah. Muat ulang daftar lalu coba lagi.", 409);
    }
    return {
        status: true,
        message: "Perangkat berhasil direset. User dapat login dari perangkat yang akan digunakan."
    };
}

async function changePassword(body) {
    const session = await requireSession(body);
    if (session.role !== "user" || !session.mustChangePassword) {
        throw apiError("Akun ini tidak sedang diwajibkan mengganti sandi.");
    }
    const newPassword = String(body.newPassword || "");
    if (newPassword.length < 8) {
        throw apiError("Sandi baru minimal 8 karakter.");
    }

    const currentRows = await selectRows("users", {
        select: "nim,nama,email,divisi,session_version,role,must_change_password",
        nim: "eq." + session.nim,
        role: "eq.user",
        limit: "1"
    });
    const account = currentRows[0];
    if (!account || !account.must_change_password) {
        throw apiError("Akun ini tidak sedang diwajibkan mengganti sandi.");
    }
    const updated = await updateRows("users", {
        nim: "eq." + session.nim,
        session_version: "eq." + Number(session.sessionVersion || 0)
    }, {
        password_hash: await hashPassword(newPassword),
        must_change_password: false,
        session_version: Number(account.session_version || 0) + 1,
        updated_at: new Date().toISOString()
    });
    if (!updated.length) {
        throw apiError("Sandi akun telah diubah. Silakan login kembali.", 401);
    }

    const user = publicUser(updated[0]);
    return {
        status: true,
        message: "Sandi berhasil diganti.",
        user,
        sessionToken: createSession(user, session.deviceId)
    };
}

async function currentQr(body) {
    await requireAdmin(body);
    const slot = currentQrSlot();
    return {
        status: true,
        qr: {
            slot,
            token: qrToken(slot),
            payload: "KAI-ABSEN|" + slot + "|" + qrToken(slot),
            expiresAt: (slot + 1) * QR_SLOT_MS - WIB_OFFSET_MS
        }
    };
}

async function markAttendance(body, action) {
    const session = await requireSession(body);
    if (session.role !== "user") {
        throw apiError("Hanya akun user yang dapat melakukan absensi.", 403);
    }
    if (session.mustChangePassword) {
        throw apiError("Ganti sandi sementara sebelum menggunakan absensi.");
    }
    const slot = getValidQrSlot(body.qr);
    const result = await databaseRequest("rpc/mark_attendance", {
        method: "POST",
        body: JSON.stringify({
            p_nim: session.nim,
            p_nama: session.nama,
            p_action: action,
            p_qr_slot: slot
        })
    });
    return result;
}

function getWibToday() {
    return new Date(Date.now() + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

function getEvidenceUpload(evidence) {
    if (evidence == null) {
        return null;
    }
    if (
        typeof evidence !== "object" ||
        typeof evidence.data !== "string" ||
        typeof evidence.mimeType !== "string"
    ) {
        throw apiError("Format bukti izin tidak valid.");
    }

    const allowedTypes = {
        "image/jpeg": "jpg",
        "image/png": "png",
        "image/webp": "webp",
        "application/pdf": "pdf"
    };
    const extension = allowedTypes[evidence.mimeType];
    if (!extension) {
        throw apiError("Bukti harus berupa JPG, PNG, WEBP, atau PDF.");
    }
    const encoded = evidence.data.replace(/^data:[^,]*;base64,/, "");
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(encoded) || encoded.length % 4 !== 0) {
        throw apiError("Format file bukti izin tidak valid.");
    }
    const buffer = Buffer.from(encoded, "base64");
    if (
        !buffer.length ||
        buffer.length > MAX_LEAVE_EVIDENCE_BYTES ||
        buffer.toString("base64") !== encoded
    ) {
        throw apiError("Ukuran bukti maksimal 3 MB.");
    }
    return { buffer, extension, mimeType: evidence.mimeType };
}

async function uploadLeaveEvidence(nim, evidence) {
    const upload = getEvidenceUpload(evidence);
    if (!upload) {
        return null;
    }
    const path = nim + "/" + randomBytes(16).toString("hex") +
        "." + upload.extension;
    await storageRequest(
        "object/" + LEAVE_EVIDENCE_BUCKET + "/" +
            path.split("/").map(encodeURIComponent).join("/"),
        {
            method: "POST",
            headers: {
                "Content-Type": upload.mimeType,
                "x-upsert": "false"
            },
            body: upload.buffer
        }
    );
    return path;
}

async function deleteLeaveEvidence(path) {
    await storageRequest(
        "object/" + LEAVE_EVIDENCE_BUCKET + "/" +
            path.split("/").map(encodeURIComponent).join("/"),
        { method: "DELETE" }
    );
}

async function submitLeave(body) {
    const session = await requireSession(body);
    if (session.role !== "user") {
        throw apiError("Hanya akun user yang dapat mengajukan izin.", 403);
    }
    if (session.mustChangePassword) {
        throw apiError("Ganti sandi sementara sebelum mengajukan izin.");
    }

    const type = String(body.type || "").trim();
    const date = String(body.date || "").trim();
    const reason = String(body.reason || "").trim();
    if (!["sakit", "keperluan"].includes(type)) {
        throw apiError("Jenis izin tidak valid.");
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < getWibToday()) {
        throw apiError("Tanggal izin harus hari ini atau setelahnya.");
    }
    if (reason.length < 5 || reason.length > 1000) {
        throw apiError("Alasan izin harus berisi 5 sampai 1000 karakter.");
    }

    const evidencePath = await uploadLeaveEvidence(session.nim, body.evidence);
    try {
        const inserted = await insertRow("leave_requests", {
            nim: session.nim,
            nama: session.nama,
            jenis: type,
            tanggal: date,
            alasan: reason,
            evidence_path: evidencePath
        });
        return {
            status: true,
            message: "Pengajuan izin berhasil dikirim dan menunggu persetujuan admin.",
            request: inserted[0]
        };
    } catch (error) {
        if (evidencePath) {
            try {
                await deleteLeaveEvidence(evidencePath);
            } catch (cleanupError) {
                console.error("[LEAVE EVIDENCE CLEANUP]", cleanupError);
            }
        }
        if (error.databaseCode === "23505") {
            throw apiError("Anda sudah memiliki pengajuan izin aktif untuk tanggal tersebut.");
        }
        throw error;
    }
}

function publicLeaveRequest(row) {
    return {
        id: row.id,
        nim: row.nim,
        nama: row.nama,
        type: row.jenis,
        date: row.tanggal,
        reason: row.alasan,
        status: row.status,
        adminNote: row.catatan_admin || "",
        hasEvidence: Boolean(row.evidence_path),
        createdAt: row.created_at
    };
}

async function listMyLeaveRequests(body) {
    const session = await requireSession(body);
    if (session.role !== "user") {
        throw apiError("Fitur ini hanya tersedia untuk akun user.", 403);
    }
    const rows = await selectAllRows("leave_requests", {
        select: "id,nim,nama,jenis,tanggal,alasan,status,catatan_admin,evidence_path,created_at",
        nim: "eq." + session.nim,
        order: "tanggal.desc,created_at.desc"
    });
    return { status: true, requests: rows.map(publicLeaveRequest) };
}

async function listLeaveRequests(body) {
    await requireAdmin(body);
    const rows = await selectAllRows("leave_requests", {
        select: "id,nim,nama,jenis,tanggal,alasan,status,catatan_admin,evidence_path,created_at",
        order: "created_at.desc"
    });
    const requests = rows.map(publicLeaveRequest);
    requests.sort((left, right) => {
        const priority = { pending: 0, approved: 1, rejected: 2 };
        return priority[left.status] - priority[right.status] ||
            right.createdAt.localeCompare(left.createdAt);
    });
    return { status: true, requests };
}

async function reviewLeaveRequest(body) {
    await requireAdmin(body);
    const id = Number(body.id);
    const decision = String(body.decision || "");
    const note = String(body.adminNote || "").trim();
    if (!Number.isSafeInteger(id) || id < 1) {
        throw apiError("Pengajuan izin tidak valid.");
    }
    if (!["approved", "rejected"].includes(decision)) {
        throw apiError("Keputusan izin tidak valid.");
    }
    if (note.length > 500) {
        throw apiError("Catatan admin maksimal 500 karakter.");
    }
    return databaseRequest("rpc/review_leave_request", {
        method: "POST",
        body: JSON.stringify({
            p_request_id: id,
            p_decision: decision,
            p_admin_note: note
        })
    });
}

async function correctAttendanceStatus(body) {
    const admin = await requireAdmin(body);
    const nim = String(body.nim || "").trim();
    const date = String(body.date || "").trim();
    const status = String(body.status || "");
    const reason = String(body.reason || "").trim();
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? new Date(date + "T00:00:00Z")
        : null;

    if (!nim || nim.length > 100) {
        throw apiError("Peserta tidak valid.");
    }
    if (
        !parsedDate ||
        !Number.isFinite(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== date ||
        date > getWibToday()
    ) {
        throw apiError("Tanggal absensi tidak valid.");
    }
    if (!["Hadir", "Izin", "Sakit", "Alpha"].includes(status)) {
        throw apiError("Status absensi tidak valid.");
    }
    if (reason.length < 5 || reason.length > 500) {
        throw apiError("Alasan koreksi harus 5 sampai 500 karakter.");
    }

    return databaseRequest("rpc/correct_attendance_status", {
        method: "POST",
        body: JSON.stringify({
            p_nim: nim,
            p_date: date,
            p_status: status,
            p_reason: reason,
            p_admin_nim: admin.nim
        })
    });
}

async function getLeaveEvidenceUrl(body) {
    const session = await requireSession(body);
    const id = Number(body.id);
    if (!Number.isSafeInteger(id) || id < 1) {
        throw apiError("Bukti izin tidak ditemukan.");
    }
    const rows = await selectRows("leave_requests", {
        select: "id,nim,evidence_path",
        id: "eq." + id,
        limit: "1"
    });
    const request = rows[0];
    if (!request || !request.evidence_path) {
        throw apiError("Bukti izin tidak ditemukan.", 404);
    }
    if (session.role !== "admin" && session.nim !== request.nim) {
        throw apiError("Anda tidak berhak melihat bukti izin ini.", 403);
    }
    const signed = await storageRequest(
        "object/sign/" + LEAVE_EVIDENCE_BUCKET + "/" +
            request.evidence_path.split("/").map(encodeURIComponent).join("/"),
        {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ expiresIn: 300 })
        }
    );
    const signedPath = String(signed.signedURL || "");
    if (!signedPath) {
        throw apiError("Tautan bukti izin gagal dibuat.", 502);
    }
    const storageBaseUrl =
        requiredEnv("SUPABASE_URL").replace(/\/+$/, "") + "/";
    const signedUrl = /^https?:\/\//i.test(signedPath)
        ? new URL(signedPath)
        : new URL(
            signedPath.replace(/^\/+/, ""),
            storageBaseUrl + "storage/v1/"
        );
    if (signedUrl.origin !== new URL(storageBaseUrl).origin) {
        throw apiError("Tautan bukti izin tidak berasal dari project Supabase.", 502);
    }
    return {
        status: true,
        url: signedUrl.toString()
    };
}

async function getHistory(body, allUsers) {
    const session = await requireSession(body);
    if (session.mustChangePassword) {
        throw apiError("Ganti sandi sementara sebelum membuka riwayat.");
    }
    if (allUsers && session.role !== "admin") {
        throw apiError("Akses admin diperlukan.", 403);
    }
    const query = {
        select: "nim,nama,tanggal,jam_masuk,jam_pulang,qr_masuk_slot,qr_pulang_slot,status",
        order: "tanggal.desc,jam_masuk.desc"
    };
    if (!allUsers) {
        query.nim = "eq." + session.nim;
    }
    const rows = await selectAllRows("attendance", query);
    return {
        status: true,
        riwayat: rows.map((row) => ({
            nim: row.nim,
            nama: row.nama,
            tanggal: row.tanggal,
            jamMasuk: row.jam_masuk || "",
            jamPulang: row.jam_pulang || "",
            qrMasukSlot: row.qr_masuk_slot == null ? "" : row.qr_masuk_slot,
            qrPulangSlot: row.qr_pulang_slot == null ? "" : row.qr_pulang_slot,
            status: row.status || ""
        }))
    };
}

function getRegistrationDate(value) {
    const registrationValue = String(value || "");
    if (/^\d{4}-\d{2}-\d{2}$/.test(registrationValue)) {
        return registrationValue;
    }
    if (!registrationValue || Number.isNaN(Date.parse(registrationValue))) {
        return "";
    }
    return new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Asia/Jakarta",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date(registrationValue));
}

function getDailyAttendanceStatus(user, date, isWorkday, attendanceRow) {
    const registrationDate = getRegistrationDate(user.tanggal_daftar);
    if (registrationDate && date < registrationDate) {
        return "Belum terdaftar";
    }
    if (!isWorkday) {
        return "Libur";
    }
    if (!attendanceRow) {
        return "Alpha";
    }

    const storedStatus = String(attendanceRow.status || "")
        .trim()
        .toLowerCase();
    if (storedStatus === "izin") {
        return "Izin";
    }
    if (storedStatus === "sakit") {
        return "Sakit";
    }
    if (storedStatus === "alpha" || storedStatus === "alpa") {
        return "Alpha";
    }
    if (storedStatus === "hadir" || attendanceRow.jam_masuk) {
        return "Hadir";
    }
    return "Alpha";
}

async function getDailyAttendanceSummary(body) {
    await requireAdmin(body);
    const date = String(body.date || getWibToday()).trim();
    const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date)
        ? new Date(date + "T00:00:00Z")
        : null;
    if (
        !parsedDate ||
        !Number.isFinite(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== date ||
        date > getWibToday()
    ) {
        throw apiError("Pilih tanggal yang valid, hari ini atau sebelumnya.");
    }

    const weekday = new Date(date + "T00:00:00Z").getUTCDay();
    const isWorkday = weekday >= 1 && weekday <= 5;
    const [users, attendance, corrections] = await Promise.all([
        selectAllRows("users", {
            select: "nim,nama,divisi,tanggal_daftar,device_label",
            role: "eq.user",
            order: "nama.asc"
        }),
        selectAllRows("attendance", {
            select: "nim,nama,tanggal,jam_masuk,jam_pulang,status",
            tanggal: "eq." + date
        }),
        selectAllRows("attendance_status_corrections", {
            select: "id,nim,status_sesudah,alasan,created_at",
            tanggal: "eq." + date,
            order: "created_at.desc,id.desc"
        })
    ]);

    const attendanceByNim = new Map(
        attendance.map((row) => [row.nim, row])
    );
    const correctionByNim = new Map();
    corrections.forEach((correction) => {
        if (!correctionByNim.has(correction.nim)) {
            correctionByNim.set(correction.nim, correction);
        }
    });
    const records = users.map((user) => {
        const attendanceRow = attendanceByNim.get(user.nim);
        const correction = correctionByNim.get(user.nim);
        const status = getDailyAttendanceStatus(
            user,
            date,
            isWorkday,
            attendanceRow
        );
        const currentCorrection =
            correction && correction.status_sesudah === status
                ? correction
                : null;

        return {
            nim: user.nim,
            nama: user.nama,
            divisi: user.divisi || "",
            deviceLabel: user.device_label || "",
            tanggal: date,
            jamMasuk: attendanceRow && attendanceRow.jam_masuk || "",
            jamPulang: attendanceRow && attendanceRow.jam_pulang || "",
            status,
            correctionReason: currentCorrection && currentCorrection.alasan || ""
        };
    });

    const summary = {
        Hadir: 0,
        Izin: 0,
        Sakit: 0,
        Alpha: 0
    };
    records.forEach((record) => {
        if (Object.prototype.hasOwnProperty.call(summary, record.status)) {
            summary[record.status] += 1;
        }
    });

    return {
        status: true,
        date,
        isWorkday,
        summary,
        records
    };
}

async function getMonthlyAttendanceReport(body) {
    await requireAdmin(body);
    const month = String(body.month || "").trim();
    const parsedMonth = /^\d{4}-(0[1-9]|1[0-2])$/.test(month)
        ? new Date(month + "-01T00:00:00Z")
        : null;
    const today = getWibToday();
    if (
        !parsedMonth ||
        !Number.isFinite(parsedMonth.getTime()) ||
        parsedMonth.toISOString().slice(0, 7) !== month ||
        month > today.slice(0, 7)
    ) {
        throw apiError("Pilih bulan yang valid, bulan ini atau sebelumnya.");
    }

    const year = parsedMonth.getUTCFullYear();
    const monthIndex = parsedMonth.getUTCMonth();
    const startDate = month + "-01";
    const nextMonthStart = new Date(
        Date.UTC(year, monthIndex + 1, 1)
    ).toISOString().slice(0, 10);
    const lastDate = month === today.slice(0, 7)
        ? today
        : new Date(Date.parse(nextMonthStart + "T00:00:00Z") - 86400000)
            .toISOString()
            .slice(0, 10);
    const [users, attendance] = await Promise.all([
        selectAllRows("users", {
            select: "nim,nama,divisi,tanggal_daftar",
            role: "eq.user",
            order: "nama.asc"
        }),
        selectAllRows("attendance", {
            select: "nim,nama,tanggal,jam_masuk,jam_pulang,status",
            tanggal: "gte." + startDate,
            and: "(tanggal.lt." + nextMonthStart + ")"
        })
    ]);

    const attendanceByNimDate = new Map(
        attendance.map((row) => [`${row.nim}:${row.tanggal}`, row])
    );
    const records = [];
    for (
        let currentDate = new Date(startDate + "T00:00:00Z");
        currentDate.toISOString().slice(0, 10) <= lastDate;
        currentDate.setUTCDate(currentDate.getUTCDate() + 1)
    ) {
        const date = currentDate.toISOString().slice(0, 10);
        const weekday = currentDate.getUTCDay();
        const isWorkday = weekday >= 1 && weekday <= 5;
        if (!isWorkday) continue;

        users.forEach((user) => {
            const registrationDate = getRegistrationDate(user.tanggal_daftar);
            if (registrationDate && date < registrationDate) return;

            const attendanceRow =
                attendanceByNimDate.get(`${user.nim}:${date}`) || null;
            records.push({
                nim: user.nim,
                nama: user.nama,
                divisi: user.divisi || "",
                tanggal: date,
                jamMasuk: attendanceRow && attendanceRow.jam_masuk || "",
                jamPulang: attendanceRow && attendanceRow.jam_pulang || "",
                status: getDailyAttendanceStatus(
                    user,
                    date,
                    isWorkday,
                    attendanceRow
                )
            });
        });
    }

    const summary = {
        Hadir: 0,
        Izin: 0,
        Sakit: 0,
        Alpha: 0
    };
    records.forEach((record) => {
        if (Object.prototype.hasOwnProperty.call(summary, record.status)) {
            summary[record.status] += 1;
        }
    });

    return {
        status: true,
        month,
        through: lastDate,
        summary,
        records
    };
}

async function route(body) {
    switch (body.action) {
        case "login":
            return login(body);
        case "register":
            return register(body);
        case "list_users":
            return listUsers(body);
        case "promote_user":
            return promoteUser(body);
        case "update_user":
            return updateUser(body);
        case "delete_user":
            return deleteUser(body);
        case "reset_password":
            return resetPassword(body);
        case "reset_user_device":
            return resetUserDevice(body);
        case "change_password":
            return changePassword(body);
        case "qr_current":
            return currentQr(body);
        case "absen_masuk":
        case "absen_pulang":
            return markAttendance(body, body.action);
        case "submit_leave":
            return submitLeave(body);
        case "my_leave_requests":
            return listMyLeaveRequests(body);
        case "list_leave_requests":
            return listLeaveRequests(body);
        case "review_leave_request":
            return reviewLeaveRequest(body);
        case "correct_attendance_status":
            return correctAttendanceStatus(body);
        case "leave_evidence_url":
            return getLeaveEvidenceUrl(body);
        case "riwayat":
            return getHistory(body, false);
        case "riwayat_semua":
            return getHistory(body, true);
        case "riwayat_harian":
            return getDailyAttendanceSummary(body);
        case "laporan_bulanan":
            return getMonthlyAttendanceReport(body);
        default:
            throw apiError("Aksi tidak dikenali.");
    }
}

module.exports = async function handler(req, res) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");

    if (req.method === "GET") {
        try {
            assertConfiguration();
            await selectRows("users", { select: "nim", limit: "0" });
            return res.status(200).json({
                status: true,
                message: "Absensi Magang KAI API siap.",
                version: "vercel-supabase-v1"
            });
        } catch (error) {
            console.error("[API HEALTH]", error);
            return res.status(503).json({
                status: false,
                message: "API belum siap. Periksa konfigurasi Vercel dan koneksi database."
            });
        }
    }
    if (req.method !== "POST") {
        res.setHeader("Allow", "GET, POST");
        return res.status(405).json({
            status: false,
            message: "Metode request tidak didukung."
        });
    }

    try {
        assertConfiguration();
        let body = req.body;
        if (Buffer.isBuffer(body)) {
            body = body.toString("utf8");
        }
        if (typeof body === "string") {
            try {
                body = JSON.parse(body);
            } catch {
                throw apiError("Format request JSON tidak valid.");
            }
        }
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            throw apiError("Format request JSON tidak valid.");
        }
        const result = await route(body);
        return res.status(200).json(result);
    } catch (error) {
        console.error("[API]", error);
        const statusCode = Number(error.statusCode) || 500;
        return res.status(statusCode).json({
            status: false,
            message: error.message || "Terjadi kesalahan pada server."
        });
    }
};
