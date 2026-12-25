const DEVICE_ID_STORAGE_KEY = "absensiDeviceId";

function createBrowserDeviceId() {
    if (!window.crypto || !window.crypto.getRandomValues) {
        throw new Error("Browser ini tidak mendukung identitas perangkat yang aman.");
    }

    const bytes = new Uint8Array(16);
    window.crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) =>
        byte.toString(16).padStart(2, "0")
    ).join("");

    return [
        hex.slice(0, 8),
        hex.slice(8, 12),
        hex.slice(12, 16),
        hex.slice(16, 20),
        hex.slice(20)
    ].join("-");
}

function getBrowserDeviceLabel() {
    const userAgent = navigator.userAgent || "";
    const isIosDevice = /iPhone|iPad|iPod/.test(userAgent) ||
        (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    const platform = isIosDevice
        ? "iOS"
        : /Android/.test(userAgent)
            ? "Android"
            : /Windows/.test(userAgent)
                ? "Windows"
                : /Mac OS/.test(userAgent)
                    ? "macOS"
                    : /Linux/.test(userAgent)
                        ? "Linux"
                        : "Perangkat";
    const browser = /EdgA\/|EdgiOS\/|Edg\//.test(userAgent)
        ? "Edge"
        : /FxiOS\/|Firefox\//.test(userAgent)
            ? "Firefox"
            : /CriOS\/|Chrome\//.test(userAgent)
                ? "Chrome"
                : /Safari\//.test(userAgent)
                    ? "Safari"
                    : "Browser";

    return `${platform} · ${browser}`;
}

function getBrowserDeviceIdentity() {
    const storedId = localStorage.getItem(DEVICE_ID_STORAGE_KEY) || "";
    const deviceId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(storedId)
        ? storedId
        : createBrowserDeviceId();
    if (deviceId !== storedId) {
        localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
    }
    return {
        deviceId,
        deviceLabel: getBrowserDeviceLabel()
    };
}

async function apiRequest(action, data = {}) {

    const payload = {

        action:
            action,

        ...data

    };


    console.log(
        "[API] REQUEST:",
        action
    );

    try {
        const device = getBrowserDeviceIdentity();
        payload.deviceId = device.deviceId;
        payload.deviceLabel = device.deviceLabel;

        if (
            action !== "login" &&
            action !== "register"
        ) {

            const storedUser =
                JSON.parse(
                    sessionStorage.getItem("user") || "null"
                );

            if (storedUser && storedUser.sessionToken) {
                payload.sessionToken =
                    storedUser.sessionToken;
            }

        }

        const response =
            await fetch(

                CONFIG.API_URL,

                {

                    method:
                        "POST",

                    headers: {
                        "Content-Type":
                            "application/json;charset=utf-8"
                    },

                    body:
                        JSON.stringify(
                            payload
                        )

                }

            );


        const text =
            await response.text();


        console.log(
            "[API] STATUS:",
            response.status
        );


        // =====================================
        // PARSE JSON
        // =====================================

        let result;


        try {

            result =
                JSON.parse(
                    text
                );

        } catch (error) {

            console.error(
                "[API] Response bukan JSON."
            );


            return {

                status:
                    false,

                message:
                    "Server tidak mengirim response JSON."

            };

        }


        if (!response.ok) {
            if (
                response.status === 401 &&
                action !== "login" &&
                action !== "register"
            ) {
                sessionStorage.removeItem("user");
                window.location.reload();
            }

            return result || {
                status: false,
                message: "HTTP Error " + response.status
            };

        }


        return result;


    } catch (error) {

        console.error(
            "[API] ERROR:",
            error
        );


        return {

            status:
                false,

            message:
                error && error.message === "Browser ini tidak mendukung identitas perangkat yang aman."
                    ? error.message
                    : "Tidak dapat terhubung ke server.",

            error:
                error.message

        };

    }

}