const QR_SLOT_MS =
    12 * 60 * 60 * 1000;

const QR_WIB_OFFSET =
    7 * 60 * 60 * 1000;

const Dashboard = {
    scannedQR: "",
    activeQrMode: "",
    activeQrSlot: null,
    qrClockTimer: null,
    qrVisibilityHandler: null,
    userClockTimer: null,
    userClockVisibilityHandler: null,
    userMonthlyAttendanceData: null,
    userMonthlyLeaveRequestsData: null,
    userMonthlyAttendanceError: "",
    userMonthlyLeaveRequestsError: "",
    userMonthlyRegistrationDate: "",
    adminHistoryData: [],
    adminDailyAttendanceData: null,
    adminUser: null,
    adminUsersData: [],
    adminUsersLoaded: false,
    adminLeaveRequestsData: [],
    lastAdminHistorySlot: null,

    getSlot: function (now = Date.now()) {

        return Math.floor(
            (now + QR_WIB_OFFSET) /
            QR_SLOT_MS
        );

    },


    getTimeQrData: async function () {

        const result =
            await apiRequest("qr_current");

        if (!result || !result.status || !result.qr) {
            throw new Error(
                result && result.message
                    ? result.message
                    : "QR tidak dapat dibuat."
            );
        }

        return result.qr;

    },


    isCurrentTimeQr: async function (value) {

        const match =
            /^KAI-ABSEN\|(\d+)\|([0-9a-f]{16})$/
                .exec(
                    String(value || "").trim()
                );


        if (!match) {

            return false;

        }


        return (
            match[1] === String(this.getSlot())
        );

    },


    ensureScannedQrIsCurrent: async function (message) {

        try {

            if (
                await this.isCurrentTimeQr(
                    this.scannedQR
                )
            ) {

                return true;

            }


            this.scannedQR = "";
            this.setUserAttendanceActionsVisible(false);

            if (message) {

                message.textContent =
                    "QR Code sudah kedaluwarsa, minta QR terbaru ke admin";

                message.classList.remove("success");
                message.classList.add("error");

            }


            Scanner.reset();
            return false;

        } catch (error) {

            if (message) {

                message.textContent =
                    error.message ||
                    "QR Code tidak dapat diverifikasi.";

                message.classList.remove("success");
                message.classList.add("error");

            }


            console.error(
                "QR VERIFICATION ERROR:",
                error.message
            );

            return false;

        }

    },


    formatWibDateTime: function (timestamp) {

        return new Intl.DateTimeFormat(
            "id-ID",
            {
                timeZone: "Asia/Jakarta",
                day: "2-digit",
                month: "2-digit",
                year: "numeric",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hourCycle: "h23"
            }
        ).format(
            new Date(timestamp)
        );

    },


    startUserClock: function () {

        this.stopUserClock();
        this.updateUserClock();

        this.userClockVisibilityHandler = () => {
            if (!document.hidden) {
                this.updateUserClock();
            }
        };

        document.addEventListener(
            "visibilitychange",
            this.userClockVisibilityHandler
        );

        this.userClockTimer = setInterval(
            () => this.updateUserClock(),
            1000
        );

    },


    stopUserClock: function () {

        if (this.userClockTimer) {
            clearInterval(this.userClockTimer);
            this.userClockTimer = null;
        }

        if (this.userClockVisibilityHandler) {
            document.removeEventListener(
                "visibilitychange",
                this.userClockVisibilityHandler
            );
            this.userClockVisibilityHandler = null;
        }

    },


    updateUserClock: function () {

        const timeElement =
            document.getElementById("userClockTime");
        const dateElement =
            document.getElementById("userClockDate");

        if (!timeElement || !dateElement) {
            this.stopUserClock();
            return;
        }

        const now = new Date();

        timeElement.textContent =
            new Intl.DateTimeFormat("id-ID", {
                timeZone: "Asia/Jakarta",
                hour: "2-digit",
                minute: "2-digit",
                second: "2-digit",
                hourCycle: "h23"
            }).format(now);
        timeElement.dateTime = now.toISOString();

        dateElement.textContent =
            new Intl.DateTimeFormat("id-ID", {
                timeZone: "Asia/Jakarta",
                weekday: "long",
                day: "numeric",
                month: "long",
                year: "numeric"
            }).format(now);

    },


    formatQrCountdown: function (expiresAt, now = Date.now()) {

        const totalSeconds =
            Math.max(
                0,
                Math.floor(
                    (expiresAt - now) / 1000
                )
            );

        const hours =
            Math.floor(totalSeconds / 3600);

        const minutes =
            Math.floor((totalSeconds % 3600) / 60);

        const seconds =
            totalSeconds % 60;


        return [
            hours,
            minutes,
            seconds
        ]
            .map(value => String(value).padStart(2, "0"))
            .join(":");

    },


    startAdminQrClock: function () {

        if (this.qrClockTimer) {

            clearInterval(this.qrClockTimer);

        }


        if (this.qrVisibilityHandler) {

            document.removeEventListener(
                "visibilitychange",
                this.qrVisibilityHandler
            );

        }


        this.qrVisibilityHandler =
            () => {

                if (
                    !document.hidden &&
                    this.activeQrMode
                ) {

                    this.updateAdminQrClock();

                }

            };


        document.addEventListener(
            "visibilitychange",
            this.qrVisibilityHandler
        );


        this.qrClockTimer =
            setInterval(
                () => this.updateAdminQrClock(),
                1000
            );

    },


    updateAdminQrClock: async function () {

        if (!this.activeQrMode) {

            return;

        }


        const now =
            Date.now();

        const currentSlot =
            this.getSlot(now);


        if (this.activeQrSlot !== currentSlot) {
            await Promise.all([
                this.generateAdminQrCodes(this.activeQrMode),
                this.loadAdminHistory(this.adminUser)
            ]);
            return;

        }

        if (this.lastAdminHistorySlot !== currentSlot) {
            await this.loadAdminHistory(this.adminUser);
        }


        const qrCardId =
            this.activeQrMode === "PULANG" ?
                "adminQrCardPulang" :
                "adminQrCardMasuk";

        const qrCard =
            document.getElementById(qrCardId);

        if (!qrCard) {

            return;

        }


        const validity =
            qrCard.querySelector(".qr-validity");

        const countdown =
            qrCard.querySelector(".qr-countdown");

        const expiresAt =
            (currentSlot + 1) * QR_SLOT_MS -
            QR_WIB_OFFSET;


        if (validity) {

            validity.textContent =
                this.formatWibDateTime(expiresAt);

        }


        if (countdown) {

            countdown.textContent =
                this.formatQrCountdown(expiresAt, now);

        }

    },

    // =========================================
    // SHOW DASHBOARD
    // =========================================

    show: async function () {

        this.stopUserClock();

        const user = Auth.getUser();

        if (!user) {
            App.showPage("loginPage");
            return;
        }

        const welcomeText =
            document.getElementById("welcomeText");

        if (welcomeText) {
            welcomeText.hidden = user.role === "admin";
            welcomeText.textContent =
                user.role === "admin"
                    ? "Halo Admin Magang KAI"
                    : "Halo, " + user.nama;
        }

        this.restoreDashboardHeader();

        if (user.mustChangePassword) {
            this.showTemporaryPasswordChange(user);
            return;
        }

        if (user.role === "admin") {

            await this.showAdmin(user);

        } else {

            await this.showUser(user);

        }

    },

    showTemporaryPasswordChange: function (user) {

        const content =
            document.getElementById("dashboardContent");

        if (!content) {
            return;
        }

        content.classList.remove("admin-dashboard-content");
        document.getElementById("dashboardPage")
            .classList.remove("user-dashboard-page");

        content.innerHTML = `
            <section class="password-change-card">
                <h2>Ganti Sandi Sementara</h2>
                <p>Admin mengatur ulang sandi akun Anda. Buat sandi baru sebelum melanjutkan.</p>
                <form id="temporaryPasswordForm">
                    <label for="newPassword">Sandi baru</label>
                    <input id="newPassword" name="newPassword" type="password"
                        minlength="8" autocomplete="new-password" required>

                    <label for="confirmNewPassword">Ulangi sandi baru</label>
                    <input id="confirmNewPassword" name="confirmNewPassword" type="password"
                        minlength="8" autocomplete="new-password" required>

                    <p id="passwordChangeMessage" class="message" role="status"></p>
                    <button class="btn-primary" type="submit">Simpan Sandi Baru</button>
                </form>
            </section>
        `;

        const form =
            document.getElementById("temporaryPasswordForm");

        form.addEventListener("submit", async (event) => {
            event.preventDefault();

            const newPassword =
                document.getElementById("newPassword").value;
            const confirmation =
                document.getElementById("confirmNewPassword").value;
            const message =
                document.getElementById("passwordChangeMessage");

            if (newPassword.length < 8) {
                message.textContent =
                    "Sandi baru minimal 8 karakter.";
                message.classList.add("error");
                return;
            }

            if (newPassword !== confirmation) {
                message.textContent =
                    "Konfirmasi sandi tidak sama.";
                message.classList.add("error");
                return;
            }

            const submitButton =
                form.querySelector('button[type="submit"]');
            submitButton.disabled = true;
            message.textContent = "Menyimpan sandi...";
            message.classList.remove("error", "success");

            try {
                const result =
                    await apiRequest("change_password", {
                        newPassword: newPassword
                    });

                if (!result || !result.status || !result.sessionToken) {
                    throw new Error(
                        result && result.message
                            ? result.message
                            : "Sandi gagal diperbarui."
                    );
                }

                const updatedUser = {
                    ...user,
                    sessionToken: result.sessionToken,
                    mustChangePassword: false,
                    sessionVersion:
                        Number(result.user.sessionVersion || 0)
                };
                localStorage.setItem(
                    "user",
                    JSON.stringify(updatedUser)
                );
                await this.show();
            } catch (error) {
                message.textContent =
                    error.message || "Sandi gagal diperbarui.";
                message.classList.add("error");
                submitButton.disabled = false;
            }
        });
    },


    // =========================================
    // DASHBOARD USER
    // =========================================

    showUser: async function (user) {

        const content =
            document.getElementById(
                "dashboardContent"
            );

        if (!content) {

            console.error(
                "dashboardContent tidak ditemukan"
            );

            return;

        }

        content.classList.remove("admin-dashboard-content");
        content.classList.add("user-dashboard-content");
        document.getElementById("dashboardPage")
            .classList.add("user-dashboard-page");
        this.userMonthlyAttendanceData = null;
        this.userMonthlyLeaveRequestsData = null;
        this.userMonthlyAttendanceError = "";
        this.userMonthlyLeaveRequestsError = "";
        this.userMonthlyRegistrationDate =
            String(user.tanggalDaftar || "").slice(0, 10);

        content.innerHTML = `
            <div class="user-layout">
                <aside class="user-sidebar">
                    <a class="user-sidebar-brand" href="#" aria-label="Absensi Magang KAI">
                        <img src="assets/kai-logo.jpeg" alt="">
                        <span><strong>Absensi Magang</strong><small>PT Kereta Api Indonesia</small></span>
                    </a>
                    <nav class="user-navigation" aria-label="Navigasi pengguna">
                        <button class="is-active" type="button" data-user-view="home" aria-current="page">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>
                            <span>Beranda</span>
                        </button>
                        <button type="button" data-user-view="leave">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h8l4 4v14H7zM15 3v5h5M10 12h6M10 16h6"/></svg>
                            <span>Pengajuan Izin</span>
                        </button>
                        <button type="button" data-user-view="history">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4M17 3v4M3 10h18"/></svg>
                            <span>Riwayat Absensi</span>
                        </button>
                    </nav>
                    <div id="userLogoutSlot" class="user-sidebar-footer"></div>
                </aside>

                <main class="user-main">
                    <header class="user-page-heading">
                        <div>
                            <h1 id="userViewHeading">Beranda</h1>
                            <p>Halo, ${this.escape(user.nama)}</p>
                        </div>
                    </header>

                    <section class="user-clock-card" aria-label="Waktu saat ini di WIB">
                        <div>
                            <p class="user-clock-label">Waktu saat ini (WIB)</p>
                            <time id="userClockTime" class="user-clock-time"></time>
                        </div>
                        <p id="userClockDate" class="user-clock-date"></p>
                    </section>

                    <section class="user-view-panel" data-user-panel="home">
                        <div class="user-home-grid">
                            <div class="user-home-primary">
                                <section class="user-profile-card">
                                    <h2>Data pengguna</h2>
                                    <dl>
                                        <div><dt>Nama</dt><dd>${this.escape(user.nama)}</dd></div>
                                        <div><dt>NIM</dt><dd>${this.escape(user.nim)}</dd></div>
                                        <div><dt>Divisi</dt><dd>${this.escape(user.divisi || "-")}</dd></div>
                                    </dl>
                                </section>

                                <section class="attendance-card user-home-card">
                                    <div class="user-card-heading">
                                        <h2>Absensi hari ini</h2>
                                        <span id="userTodayStatusBadge" class="user-status-badge">Belum absen</span>
                                    </div>
                                    <div class="user-today-times">
                                        <div><span>Masuk</span><strong id="userTodayCheckIn">-</strong></div>
                                        <div><span>Pulang</span><strong id="userTodayCheckOut">-</strong></div>
                                    </div>
                                    <p class="user-card-help">Scan QR Masuk untuk memulai absensi hari ini.</p>
                                </section>

                                <section class="attendance-card user-home-card user-scanner-card">
                                    <div class="user-card-heading">
                                        <h2>Scan QR absensi</h2>
                                        <button id="btnBukaKamera" class="btn-primary user-camera-button" type="button">
                                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7V5a1 1 0 0 1 1-1h2M17 4h2a1 1 0 0 1 1 1v2M20 17v2a1 1 0 0 1-1 1h-2M7 20H5a1 1 0 0 1-1-1v-2M8 12h8"/></svg>
                                            Buka Kamera
                                        </button>
                                    </div>
                                    <p class="user-card-help">Scan QR Masuk saat datang dan QR Pulang saat selesai.</p>
                                    <div id="qrReader"></div>
                                    <div id="scanResult" class="message">Kamera akan tampil di sini.</div>
                                    <div id="userAttendanceActions" class="attendance-buttons hidden">
                                        <button id="btnAbsenMasuk" class="btn-attendance" type="button">Absen Masuk</button>
                                        <button id="btnAbsenPulang" class="btn-attendance" type="button">Absen Pulang</button>
                                    </div>
                                    <p id="attendanceMessage" class="message" role="status"></p>
                                </section>
                            </div>

                            <aside class="user-home-secondary">
                                <section class="user-month-summary">
                                    <h2>Ringkasan bulan ini</h2>
                                    <div class="user-month-stats">
                                        <div class="user-month-stat stat-present"><strong id="userMonthlyPresent">-</strong><span>Hadir</span></div>
                                        <div class="user-month-stat stat-leave"><strong id="userMonthlyLeave">-</strong><span>Izin</span></div>
                                        <div class="user-month-stat stat-sick"><strong id="userMonthlySick">-</strong><span>Sakit</span></div>
                                        <div class="user-month-stat stat-absent"><strong id="userMonthlyAbsent">-</strong><span>Alpha</span></div>
                                    </div>
                                    <div class="user-month-progress" role="progressbar"
                                        aria-label="Persentase kehadiran bulan ini"
                                        aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">
                                        <span id="userMonthlyProgressBar"></span>
                                    </div>
                                    <p id="userMonthlySummaryNote" class="user-month-summary-note">
                                        Memuat ringkasan bulan ini...
                                    </p>
                                </section>
                            </aside>
                        </div>
                    </section>

                    <section class="user-view-panel hidden" data-user-panel="leave">
                        <section class="history-card leave-request-card">
                            <h2>Pengajuan Izin</h2>
                            <p class="leave-request-help">
                                Ajukan izin sakit atau keperluan untuk satu hari. Pengajuan akan diperiksa admin.
                            </p>
                            <form id="leaveRequestForm">
                                <div class="form-group">
                                    <label for="leaveType">Jenis izin</label>
                                    <select id="leaveType" name="type" required>
                                        <option value="sakit">Sakit</option>
                                        <option value="keperluan">Ada keperluan</option>
                                    </select>
                                </div>
                                <div class="form-group">
                                    <label for="leaveDate">Tanggal izin</label>
                                    <input id="leaveDate" name="date" type="date" required>
                                </div>
                                <div class="form-group">
                                    <label for="leaveReason">Alasan</label>
                                    <textarea id="leaveReason" name="reason" minlength="5"
                                        maxlength="1000" rows="3" required></textarea>
                                </div>
                                <div class="form-group">
                                    <label for="leaveEvidence">Bukti (opsional: JPG, PNG, WEBP, PDF; maksimal 3 MB)</label>
                                    <input id="leaveEvidence" name="evidence" type="file"
                                        accept="image/jpeg,image/png,image/webp,application/pdf">
                                </div>
                                <button class="btn-primary" type="submit">Kirim Pengajuan</button>
                            </form>
                            <p id="leaveRequestMessage" class="message" role="status"></p>
                            <div class="section-header">
                                <h3>Pengajuan Saya</h3>
                                <button id="btnRefreshLeaveRequests" class="btn-secondary" type="button">Refresh</button>
                            </div>
                            <div id="myLeaveRequests">Memuat pengajuan izin...</div>
                        </section>
                    </section>

                    <section class="user-view-panel hidden" data-user-panel="history">
                        <div class="history-card">
                            <div class="section-header">
                                <h2>Riwayat Absensi</h2>
                                <button id="btnRefreshHistory" class="btn-secondary" type="button">Refresh</button>
                            </div>
                            <div id="historyContainer">Memuat riwayat...</div>
                        </div>
                    </section>
                </main>
            </div>
        `;

        this.moveLogoutToSidebar("userLogoutSlot", "user-logout");

        content.querySelectorAll("[data-user-view]").forEach((button) => {
            button.addEventListener("click", () => {
                const view = button.dataset.userView;
                content.querySelectorAll("[data-user-view]").forEach((item) => {
                    item.classList.toggle("is-active", item === button);
                    if (item === button) {
                        item.setAttribute("aria-current", "page");
                    } else {
                        item.removeAttribute("aria-current");
                    }
                });
                content.querySelectorAll("[data-user-panel]").forEach((panel) => {
                    panel.classList.toggle("hidden", panel.dataset.userPanel !== view);
                });
                const heading = document.getElementById("userViewHeading");
                if (heading) {
                    heading.textContent = button.querySelector("span").textContent;
                }
            });
        });

        this.startUserClock();

        // =====================================
        // EVENT BUTTON ABSEN MASUK
        // =====================================

        const btnMasuk =
            document.getElementById(
                "btnAbsenMasuk"
            );

        if (btnMasuk) {

            btnMasuk.addEventListener(
                "click",
                () => {

                    this.absenMasuk(user);

                }
            );

        }


        // =====================================
        // EVENT BUTTON ABSEN PULANG
        // =====================================

        const btnPulang =
            document.getElementById(
                "btnAbsenPulang"
            );

        if (btnPulang) {

            btnPulang.addEventListener(
                "click",
                () => {

                    this.absenPulang(user);

                }
            );

        }


        // =====================================
        // EVENT REFRESH
        // =====================================

        const btnRefresh =
            document.getElementById(
                "btnRefreshHistory"
            );

        if (btnRefresh) {

            btnRefresh.addEventListener(
                "click",
                () => {

                    this.loadHistory(user);

                }
            );

        }

        const leaveDate = document.getElementById("leaveDate");
        if (leaveDate) {
            leaveDate.min = new Date(Date.now() + QR_WIB_OFFSET)
                .toISOString()
                .slice(0, 10);
        }

        const leaveForm = document.getElementById("leaveRequestForm");
        if (leaveForm) {
            leaveForm.addEventListener("submit", (event) => {
                event.preventDefault();
                this.submitLeaveRequest(leaveForm);
            });
        }

        const leaveRefresh = document.getElementById("btnRefreshLeaveRequests");
        if (leaveRefresh) {
            leaveRefresh.addEventListener(
                "click",
                () => this.loadMyLeaveRequests()
            );
        }

        const myLeaveRequests = document.getElementById("myLeaveRequests");
        if (myLeaveRequests) {
            myLeaveRequests.addEventListener("click", (event) => {
                const button = event.target.closest("[data-leave-evidence]");
                if (button) {
                    this.openLeaveEvidence(
                        Number(button.dataset.leaveEvidence),
                        button
                    );
                }
            });
        }

const btnBukaKamera =
    document.getElementById(
        "btnBukaKamera"
    );


if (btnBukaKamera) {

    btnBukaKamera.addEventListener(
        "click",
        async () => {

            const scanResult =
                document.getElementById(
                    "scanResult"
                );


            btnBukaKamera.disabled =
                true;


            btnBukaKamera.textContent =
                "Membuka Kamera...";


            if (scanResult) {

                scanResult.textContent =
                    "Meminta izin kamera...";

                scanResult.classList.remove(
                    "error",
                    "success"
                );

            }


            try {

                await this.startScanner(
                    user
                );


                if (scanResult) {

                    scanResult.textContent =
                        "✅ Kamera aktif. Arahkan kamera ke QR Code Admin.";

                    scanResult.classList.add(
                        "success"
                    );

                }


                btnBukaKamera.textContent =
                    "Kamera Aktif";


            } catch (error) {

                console.error(
                    "BUTTON CAMERA ERROR:",
                    error
                );


                if (scanResult) {

                    scanResult.textContent =
                        "❌ " +
                        (
                            error.message ||
                            "Kamera tidak dapat dibuka."
                        );

                    scanResult.classList.add(
                        "error"
                    );

                }


                btnBukaKamera.disabled =
                    false;

                btnBukaKamera.textContent =
                    "Buka Kamera";

            }

        }
    );

}


        // =====================================
        // LOAD RIWAYAT
        // =====================================

        await this.loadHistory(user);
        await this.loadMyLeaveRequests();


    },

    restoreDashboardHeader: function () {
        const dashboardPage = document.getElementById("dashboardPage");
        if (dashboardPage) {
            dashboardPage.classList.remove(
                "user-dashboard-page",
                "admin-dashboard-page"
            );
        }

        const content = document.getElementById("dashboardContent");
        if (content) {
            content.classList.remove("user-dashboard-content");
        }

        const logoutButton = document.getElementById("logoutButton");
        const dashboardHeader = document.querySelector(".dashboard-header");
        if (logoutButton && dashboardHeader) {
            logoutButton.classList.remove("user-logout", "admin-logout");
            logoutButton.textContent = "Logout";
            dashboardHeader.appendChild(logoutButton);
        }
    },

    moveLogoutToSidebar: function (slotId, logoutClass) {
        const logoutButton = document.getElementById("logoutButton");
        const slot = document.getElementById(slotId);
        if (!logoutButton || !slot) return;

        logoutButton.classList.add(logoutClass);
        logoutButton.setAttribute("aria-label", "Logout");
        logoutButton.innerHTML = `
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 17l5-5-5-5M15 12H3M12 3h7a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-7"/></svg>
            <span>Logout</span>
        `;
        slot.appendChild(logoutButton);
    },


    // =========================================
    // ABSEN MASUK
    // =========================================

    absenMasuk: async function (user) {

    const message =
        document.getElementById(
            "attendanceMessage"
        );


    // =========================================
    // CEK QR
    // =========================================

    if (!this.scannedQR) {

        if (message) {

            message.textContent =
                "Silakan scan QR Code absensi terlebih dahulu.";

        }

        return;

    }


    if (
        !await this.ensureScannedQrIsCurrent(
            message
        )
    ) {

        return;

    }


    if (message) {

        message.textContent =
            "Memproses absen masuk...";

    }


    try {

        const result =
            await apiRequest(

                "absen_masuk",

                {

                    nim:
                        user.nim,

                    qr:
                        this.scannedQR

                }

            );


        if (message) {

            message.textContent =
                result.message ||
                "Tidak ada response.";

            message.classList.remove(
                "error"
            );
            message.classList.remove(
                "success"
            );

            if (result.status) {

                message.classList.add(
                    "success"
                );

            } else {

                message.classList.add(
                    "error"
                );

            }

        }


        if (result.status) {

            await this.loadHistory(
                user
            );

        }


    } catch (error) {

        console.error(
            "ABSEN MASUK ERROR:",
            error
        );


        if (message) {

            message.textContent =
                "Gagal melakukan absen masuk.";

        }

    }

},


    // =========================================
    // ABSEN PULANG
    // =========================================

    absenPulang: async function (user) {

    const message =
        document.getElementById(
            "attendanceMessage"
        );


    // =========================================
    // CEK QR
    // =========================================

    if (!this.scannedQR) {

        if (message) {

            message.textContent =
                "Silakan scan QR Code absensi terlebih dahulu.";

        }

        return;

    }


    if (
        !await this.ensureScannedQrIsCurrent(
            message
        )
    ) {

        return;

    }


    if (message) {

        message.textContent =
            "Memproses absen pulang...";

    }


    try {

        const result =
            await apiRequest(

                "absen_pulang",

                {

                    nim:
                        user.nim,

                    qr:
                        this.scannedQR

                }

            );


        if (message) {

            message.textContent =
                result.message ||
                "Tidak ada response.";

            message.classList.remove(
                "error"
            );
            message.classList.remove(
                "success"
            );

            if (result.status) {

                message.classList.add(
                    "success"
                );

            } else {

                message.classList.add(
                    "error"
                );

            }

        }


        if (result.status) {

            await this.loadHistory(
                user
            );

        }


    } catch (error) {

        console.error(
            "ABSEN PULANG ERROR:",
            error
        );


        if (message) {

            message.textContent =
                "Gagal melakukan absen pulang.";

        }

    }

},


    // =========================================
    // RIWAYAT USER
    // =========================================

    loadHistory: async function (user) {

        const container =
            document.getElementById(
                "historyContainer"
            );


        if (!container) {

            return;

        }


        container.innerHTML =
            "Memuat riwayat...";


        try {

            const result =
                await apiRequest(
                    "riwayat",
                    {
                        nim: user.nim
                    }
                );


            if (!result.status) {
                this.userMonthlyAttendanceData = null;
                this.userMonthlyAttendanceError =
                    result.message || "Gagal mengambil riwayat absensi.";
                this.updateUserMonthlySummary();
                this.updateUserTodayAttendance(null);

                container.innerHTML = `

                    <p class="error">

                        ${this.escape(
                            result.message ||
                            "Gagal mengambil riwayat."
                        )}

                    </p>

                `;

                return;

            }


            const data =
                result.riwayat || [];

            this.userMonthlyAttendanceData = data;
            this.userMonthlyAttendanceError = "";
            this.updateUserMonthlySummary();
            this.updateUserTodayAttendance(data);


            if (data.length === 0) {

                container.innerHTML = `

                    <div class="empty">

                        Belum ada riwayat
                        absensi.

                    </div>

                `;

                return;

            }


            let html = `

                <div class="table-wrapper">

                    <table>

                        <thead>

                            <tr>

                                <th>
                                    Tanggal
                                </th>

                                <th>
                                    Masuk
                                </th>

                                <th>
                                    Pulang
                                </th>

                                <th>
                                    Status
                                </th>

                            </tr>

                        </thead>


                        <tbody>

            `;


            data.forEach(item => {

                html += `

                    <tr>

                        <td>
                            ${this.escape(
                                item.tanggal
                            )}
                        </td>

                        <td>
                            ${this.escape(
                                item.jamMasuk || "-"
                            )}
                        </td>

                        <td>
                            ${this.escape(
                                item.jamPulang || "-"
                            )}
                        </td>

                        <td>
                            ${this.escape(
                                item.status || "-"
                            )}
                        </td>

                    </tr>

                `;

            });


            html += `

                        </tbody>

                    </table>

                </div>

            `;


            container.innerHTML =
                html;


        } catch (error) {
            this.userMonthlyAttendanceData = null;
            this.userMonthlyAttendanceError =
                error.message || "Gagal mengambil riwayat absensi.";
            this.updateUserMonthlySummary();
            this.updateUserTodayAttendance(null);

            console.error(
                "LOAD RIWAYAT ERROR:",
                error
            );


            container.innerHTML = `

                <p class="error">

                    Gagal mengambil
                    riwayat absensi.

                </p>

            `;

        }

    },

    getLeaveStatusLabel: function (status) {
        return {
            pending: "Menunggu persetujuan",
            approved: "Disetujui",
            rejected: "Ditolak"
        }[status] || status || "-";
    },

    submitLeaveRequest: async function (form) {
        const message = document.getElementById("leaveRequestMessage");
        const submitButton = form.querySelector('button[type="submit"]');
        const evidenceFile =
            document.getElementById("leaveEvidence").files[0] || null;

        if (evidenceFile && evidenceFile.size > 3 * 1024 * 1024) {
            message.textContent = "Ukuran bukti maksimal 3 MB.";
            message.classList.add("error");
            return;
        }

        message.textContent = "Mengirim pengajuan izin...";
        message.classList.remove("error", "success");
        submitButton.disabled = true;

        try {
            let evidence = null;
            if (evidenceFile) {
                const data = await new Promise((resolve, reject) => {
                    const reader = new FileReader();
                    reader.onload = () => resolve(reader.result);
                    reader.onerror = () => reject(
                        new Error("File bukti tidak dapat dibaca.")
                    );
                    reader.readAsDataURL(evidenceFile);
                });
                evidence = {
                    data: data,
                    mimeType: evidenceFile.type
                };
            }

            const result = await apiRequest("submit_leave", {
                type: document.getElementById("leaveType").value,
                date: document.getElementById("leaveDate").value,
                reason: document.getElementById("leaveReason").value.trim(),
                evidence: evidence
            });
            if (!result || !result.status) {
                throw new Error(
                    result && result.message
                        ? result.message
                        : "Pengajuan izin gagal dikirim."
                );
            }

            form.reset();
            document.getElementById("leaveDate").min =
                new Date(Date.now() + QR_WIB_OFFSET)
                    .toISOString()
                    .slice(0, 10);
            message.textContent = result.message;
            message.classList.add("success");
            await this.loadMyLeaveRequests();
        } catch (error) {
            message.textContent = error.message || "Pengajuan izin gagal dikirim.";
            message.classList.add("error");
        } finally {
            submitButton.disabled = false;
        }
    },

    loadMyLeaveRequests: async function () {
        const container = document.getElementById("myLeaveRequests");
        if (!container) return;

        container.textContent = "Memuat pengajuan izin...";
        try {
            const result = await apiRequest("my_leave_requests");
            if (!result || !result.status) {
                throw new Error(
                    result && result.message
                        ? result.message
                        : "Pengajuan izin gagal dimuat."
                );
            }
            const requests = result.requests || [];
            this.userMonthlyLeaveRequestsData = requests;
            this.userMonthlyLeaveRequestsError = "";
            this.updateUserMonthlySummary();
            if (!requests.length) {
                container.innerHTML =
                    '<p class="empty">Belum ada pengajuan izin.</p>';
                return;
            }

            container.innerHTML = `
                <div class="table-wrapper">
                    <table>
                        <thead>
                            <tr>
                                <th>Tanggal</th>
                                <th>Jenis</th>
                                <th>Alasan</th>
                                <th>Status</th>
                                <th>Catatan Admin</th>
                                <th>Bukti</th>
                            </tr>
                        </thead>
                        <tbody>${requests.map((request) => `
                            <tr>
                                <td>${this.escape(request.date)}</td>
                                <td>${request.type === "sakit" ? "Sakit" : "Keperluan"}</td>
                                <td>${this.escape(request.reason)}</td>
                                <td>${this.escape(this.getLeaveStatusLabel(request.status))}</td>
                                <td>${this.escape(request.adminNote || "-")}</td>
                                <td>${request.hasEvidence
                                    ? `<button class="btn-secondary" type="button"
                                        data-leave-evidence="${Number(request.id)}">Lihat</button>`
                                    : "-"}</td>
                            </tr>
                        `).join("")}</tbody>
                    </table>
                </div>
            `;
        } catch (error) {
            this.userMonthlyLeaveRequestsData = null;
            this.userMonthlyLeaveRequestsError =
                error.message || "Pengajuan izin gagal dimuat.";
            this.updateUserMonthlySummary();
            container.innerHTML = `
                <p class="error">${this.escape(
                    this.userMonthlyLeaveRequestsError
                )}</p>
            `;
        }
    },

    openLeaveEvidence: async function (id, button, messageTargetId) {
        const message = document.getElementById(
            messageTargetId ||
                (Auth.getUser() && Auth.getUser().role === "admin"
                    ? "adminLeaveMessage"
                    : "leaveRequestMessage")
        );
        if (message) {
            message.textContent = "";
            message.classList.remove("error", "success");
        }
        const evidenceWindow = window.open("about:blank", "_blank");
        if (!evidenceWindow) {
            if (message) {
                message.textContent = "Izinkan pop-up untuk membuka bukti.";
                message.classList.add("error");
            }
            return;
        }

        button.disabled = true;
        try {
            const result = await apiRequest("leave_evidence_url", { id: id });
            if (!result || !result.status || !result.url) {
                throw new Error(
                    result && result.message
                        ? result.message
                        : "Bukti izin tidak dapat dibuka."
                );
            }
            evidenceWindow.location = result.url;
        } catch (error) {
            evidenceWindow.close();
            if (message) {
                message.textContent = error.message || "Bukti izin tidak dapat dibuka.";
                message.classList.add("error");
            }
        } finally {
            button.disabled = false;
        }
    },


    // =========================================
    // DASHBOARD ADMIN
    // =========================================

    showAdmin: async function (admin) {
        this.adminUser = admin;
        const dashboardPage = document.getElementById("dashboardPage");
        if (dashboardPage) {
            dashboardPage.classList.add("admin-dashboard-page");
        }

        const content =
            document.getElementById(
                "dashboardContent"
            );


        if (!content) {

            return;

        }

        content.classList.add("admin-dashboard-content");

        content.innerHTML = `
            <div class="admin-layout">
                <aside class="admin-sidebar">
                    <a class="admin-sidebar-brand" href="#" aria-label="Dashboard Admin">
                        <img src="assets/kai-logo.jpeg" alt="">
                        <span>Admin KAI</span>
                    </a>
                    <nav class="admin-navigation" aria-label="Navigasi dashboard admin">
                        <button class="is-active" type="button" data-admin-view="home" aria-label="Beranda" aria-current="page">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1z"/></svg>
                            <span>Beranda</span>
                        </button>
                        <button type="button" data-admin-view="participants" aria-label="Data Peserta">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>
                            <span>Data Peserta</span>
                        </button>
                        <button type="button" data-admin-view="attendance" aria-label="Absensi Harian">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="17" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M8 15l2 2 5-5"/></svg>
                            <span>Absensi Harian</span>
                        </button>
                        <button type="button" data-admin-view="leave" aria-label="Pengajuan Izin">
                            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h8"/></svg>
                            <span>Pengajuan Izin</span>
                        </button>
                    </nav>
                    <div id="adminLogoutSlot" class="admin-sidebar-footer"></div>
                </aside>

                <main class="admin-main">
                    <section id="adminHome" class="admin-view-panel">
                        <div class="admin-home-toolbar">
                            <div>
                                <h2>Beranda</h2>
                                <p id="adminHomeDateLine"></p>
                            </div>
                            <div class="admin-home-tools">
                                <label class="admin-global-search">
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg>
                                    <input id="adminDashboardSearch" type="search"
                                        placeholder="Cari nama atau NIM..." autocomplete="off"
                                        aria-label="Cari peserta berdasarkan nama atau NIM">
                                </label>
                                <button id="btnAdminShowQr" class="btn-primary admin-show-qr" type="button">
                                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3h-3zM19 14v2M14 20h2M19 19v2M21 21h-2"/></svg>
                                    Tampilkan QR
                                </button>
                            </div>
                        </div>

                        <div class="admin-home-stats">
                            <article class="admin-home-stat stat-total">
                                <span class="admin-home-stat-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/></svg></span>
                                <div><strong id="adminTotal">-</strong><span>Total Mahasiswa Magang</span></div>
                            </article>
                            <article class="admin-home-stat stat-present">
                                <span class="admin-home-stat-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12 4 4L19 6"/></svg></span>
                                <div><strong id="adminTodayPresent">-</strong><span>Hadir Hari Ini</span></div>
                            </article>
                            <article class="admin-home-stat stat-leave">
                                <span class="admin-home-stat-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M6 3h12v18H6zM9 8h6M9 12h6M9 16h4"/></svg></span>
                                <div><strong id="adminTodayLeave">-</strong><span>Izin / Sakit</span></div>
                            </article>
                            <article class="admin-home-stat stat-absent">
                                <span class="admin-home-stat-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span>
                                <div><strong id="adminTodayAbsent">-</strong><span>Belum Absen / Alpha</span></div>
                            </article>
                        </div>

                        <div class="admin-home-grid">
                            <div class="admin-home-primary">
                                <section class="admin-home-card">
                                    <div class="admin-home-card-heading">
                                        <div>
                                            <h3>Kehadiran Hari Ini</h3>
                                            <p id="adminHomeAttendanceNote">Hadir, Izin, Sakit, Alpha, dan status lainnya.</p>
                                        </div>
                                        <div class="admin-home-card-actions">
                                            <select id="adminHomeAttendanceStatusFilter" aria-label="Filter status kehadiran">
                                                <option value="Semua">Semua status</option>
                                                <option value="Hadir">Hadir</option>
                                                <option value="Izin">Izin</option>
                                                <option value="Sakit">Sakit</option>
                                                <option value="Alpha">Alpha</option>
                                                <option value="Libur">Libur</option>
                                                <option value="Belum terdaftar">Belum terdaftar</option>
                                            </select>
                                            <button id="btnOpenMonthlyReport" class="btn-secondary admin-home-link admin-export-report-button"
                                                type="button" aria-haspopup="dialog">
                                                Export laporan (PDF)
                                            </button>
                                            <button class="btn-secondary admin-home-link" type="button" data-admin-view="attendance">Lihat semua</button>
                                        </div>
                                    </div>
                                    <div id="adminHomeDailyAttendanceTable">Memuat kehadiran hari ini...</div>
                                </section>

                                <section class="admin-home-card">
                                    <div class="admin-home-card-heading">
                                        <div>
                                            <h3>Data Peserta</h3>
                                            <p>Ringkasan peserta magang terdaftar.</p>
                                        </div>
                                        <button class="btn-secondary admin-home-link" type="button" data-admin-view="participants">Lihat semua</button>
                                    </div>
                                    <div id="adminHomeParticipants">Memuat peserta...</div>
                                </section>
                            </div>

                            <aside class="admin-home-secondary">
                                <section id="adminHomeQrCard" class="admin-home-card admin-home-qr-card">
                                    <div class="admin-home-card-heading">
                                        <h3>Periode QR</h3>
                                        <span id="adminQrStatus" class="admin-qr-status is-loading">Memuat...</span>
                                    </div>
                                    <p id="adminHomeQrMessage" class="admin-home-qr-message">QR absensi untuk hari ini.</p>
                                    <div class="admin-qr-controls">
                                        <button id="btnShowQrMasuk" class="btn-primary" type="button">Tampilkan QR Masuk</button>
                                        <button id="btnShowQrPulang" class="btn-success" type="button">Tampilkan QR Pulang</button>
                                    </div>
                                    <div class="admin-qr-grid">
                                        <div id="adminQrCardMasuk" class="admin-qr-card qr-masuk hidden">
                                            <h4>QR Absen Masuk</h4>
                                            <div id="adminQrMasuk" class="qr-box"></div>
                                            <p>Scan untuk absen masuk.</p>
                                            <p>Berlaku sampai: <span class="qr-validity"></span> WIB</p>
                                            <p>Berganti dalam: <span class="qr-countdown"></span></p>
                                        </div>
                                        <div id="adminQrCardPulang" class="admin-qr-card qr-pulang hidden">
                                            <h4>QR Absen Pulang</h4>
                                            <div id="adminQrPulang" class="qr-box"></div>
                                            <p>Scan untuk absen pulang.</p>
                                            <p>Berlaku sampai: <span class="qr-validity"></span> WIB</p>
                                            <p>Berganti dalam: <span class="qr-countdown"></span></p>
                                        </div>
                                    </div>
                                    <p class="admin-home-period-count">Absensi periode aktif: <strong id="adminPeriodAttendanceTotal">-</strong></p>
                                </section>

                                <section class="admin-home-card">
                                    <div class="admin-home-card-heading">
                                        <h3>Pengajuan Izin Terbaru</h3>
                                        <button class="admin-home-text-link" type="button" data-admin-view="leave">Semua</button>
                                    </div>
                                    <p id="adminHomeLeaveMessage" class="message" role="status"></p>
                                    <div id="adminRecentLeaveRequests">Memuat pengajuan izin...</div>
                                </section>
                            </aside>
                        </div>
                    </section>

                    <section id="adminParticipants" class="admin-view-panel hidden">
                        <div class="admin-page-heading">
                            <div>
                                <h2>Data Peserta</h2>
                                <p>Kelola data dan akses akun peserta magang.</p>
                            </div>
                        </div>
                        <section id="adminUserManagement" class="admin-user-management">
                            <div class="section-header">
                                <div>
                                    <h3>Kelola Akun</h3>
                                    <p>Edit data akun, reset sandi, reset perangkat login, atau hapus akun. Riwayat absensi tetap disimpan jika akun dihapus.</p>
                                </div>
                                <button id="btnAdminUsersRefresh" class="btn-secondary" type="button">Muat Ulang</button>
                            </div>
                            <div class="admin-user-filters">
                                <label class="admin-search-field">
                                    <span>Cari peserta</span>
                                    <input id="adminUserSearch" type="search" placeholder="Cari NIM atau nama..." autocomplete="off">
                                </label>
                                <label>
                                    <span>Filter divisi</span>
                                    <select id="adminUserDivisionFilter">
                                        <option value="">Semua divisi</option>
                                    </select>
                                </label>
                            </div>
                            <p id="adminUsersMessage" class="message" role="status"></p>
                            <div id="adminUsers">Memuat akun user...</div>
                        </section>
                    </section>

                    <section id="adminAttendancePanel" class="admin-view-panel hidden">
                        <div class="admin-page-heading">
                            <div>
                                <h2>Absensi Harian</h2>
                                <p>Riwayat kehadiran harian dan data absensi periode aktif.</p>
                            </div>
                        </div>
                        <section id="adminDailyAttendance" class="admin-user-management admin-daily-attendance">
                            <div class="section-header">
                                <div>
                                    <h3>Riwayat Kehadiran Harian</h3>
                                    <p>Ringkasan Hadir, Izin, Sakit, dan Alpha untuk tanggal yang dipilih. Alpha dihitung Senin–Jumat; akhir pekan dan hari libur nasional tidak diperhitungkan.</p>
                                </div>
                            </div>
                            <div class="admin-daily-controls">
                                <label for="adminAttendanceDate">Tanggal</label>
                                <input id="adminAttendanceDate" type="date">
                                <button id="btnAdminDailyRefresh" class="btn-primary" type="button">Tampilkan</button>
                                <label for="adminAttendanceStatusFilter">Filter status</label>
                                <select id="adminAttendanceStatusFilter">
                                    <option value="Semua">Semua status</option>
                                    <option value="Hadir">Hadir</option>
                                    <option value="Izin">Izin</option>
                                    <option value="Sakit">Sakit</option>
                                    <option value="Alpha">Alpha</option>
                                    <option value="Libur">Libur</option>
                                    <option value="Belum terdaftar">Belum terdaftar</option>
                                </select>
                            </div>
                            <p id="adminDailyAttendanceMessage" class="admin-history-note" role="status"></p>
                            <div id="adminDailyAttendanceSummary" class="attendance-summary"></div>
                            <div id="adminDailyAttendanceTable">Pilih tanggal untuk memuat riwayat.</div>
                        </section>
                        <div id="adminAttendanceCorrectionModal" class="admin-modal hidden"
                            role="dialog" aria-modal="true"
                            aria-labelledby="adminAttendanceCorrectionTitle">
                            <div class="admin-modal-card">
                                <form id="adminAttendanceCorrectionForm">
                                    <div class="admin-modal-header">
                                        <div>
                                            <h3 id="adminAttendanceCorrectionTitle">Ubah Status Absensi</h3>
                                            <p id="adminAttendanceCorrectionParticipant"></p>
                                            <p id="adminAttendanceCorrectionCurrent"></p>
                                        </div>
                                        <button class="admin-modal-close" type="button"
                                            data-close-attendance-correction aria-label="Tutup">×</button>
                                    </div>
                                    <input id="adminAttendanceCorrectionNim" type="hidden">
                                    <input id="adminAttendanceCorrectionDate" type="hidden">
                                    <label class="admin-correction-field" for="adminAttendanceCorrectionStatus">
                                        Status baru
                                        <select id="adminAttendanceCorrectionStatus" required>
                                            <option value="" selected disabled>Pilih status baru</option>
                                            <option value="Hadir">Hadir</option>
                                            <option value="Izin">Izin</option>
                                            <option value="Sakit">Sakit</option>
                                            <option value="Alpha">Alpha</option>
                                        </select>
                                    </label>
                                    <label class="admin-correction-field" for="adminAttendanceCorrectionReason">
                                        Alasan koreksi
                                        <textarea id="adminAttendanceCorrectionReason"
                                            rows="4" minlength="5" maxlength="500" required
                                            aria-describedby="adminAttendanceCorrectionHelp"></textarea>
                                    </label>
                                    <p id="adminAttendanceCorrectionHelp" class="admin-correction-help">
                                        Jelaskan alasan perubahan status (5–500 karakter). Waktu masuk/pulang tetap mengikuti rekaman scan.
                                    </p>
                                    <p id="adminAttendanceCorrectionMessage" class="message" role="status"></p>
                                    <div class="admin-modal-actions">
                                        <button class="btn-primary" type="submit">Simpan koreksi</button>
                                        <button class="btn-secondary" type="button"
                                            data-close-attendance-correction>Batal</button>
                                    </div>
                                </form>
                            </div>
                        </div>
                        <section id="adminAttendance" class="admin-user-management admin-attendance-section">
                            <div class="section-header">
                                <h3>Data Absensi Periode Aktif</h3>
                                <button id="btnAdminRefresh" class="btn-secondary" type="button">Refresh</button>
                            </div>
                            <div class="admin-history-controls">
                                <strong id="adminQrPeriodLabel">Memuat periode QR...</strong>
                                <button id="btnAdminPrintHistory" class="btn-primary" type="button" disabled>Cetak Periode Aktif</button>
                                <button id="btnAdminDownloadHistory" class="btn-secondary" type="button" disabled>Unduh CSV Aktif</button>
                            </div>
                            <p class="admin-history-note">Dashboard hanya menampilkan absensi dari periode QR aktif. Data periode sebelumnya tetap tersimpan di spreadsheet.</p>
                            <div id="adminHistory">Memuat data...</div>
                        </section>
                    </section>

                    <section id="adminLeaveManagement" class="admin-view-panel hidden">
                        <div class="admin-page-heading">
                            <div>
                                <h2>Pengajuan Izin</h2>
                                <p>Tinjau izin sakit atau keperluan yang diajukan peserta.</p>
                            </div>
                            <button id="btnAdminLeaveRefresh" class="btn-secondary" type="button">Muat Ulang</button>
                        </div>
                        <section class="admin-user-management">
                            <div id="adminLeaveMessage" class="message" role="status"></div>
                            <div id="adminLeaveRequests">Memuat pengajuan izin...</div>
                        </section>
                    </section>
                    <div id="adminUserEditModal" class="admin-modal hidden" role="dialog"
                        aria-modal="true" aria-labelledby="adminUserEditTitle" data-user-row>
                        <div class="admin-modal-card">
                            <div class="admin-modal-header">
                                <div>
                                    <h3 id="adminUserEditTitle">Edit Peserta</h3>
                                    <p>NIM: <strong data-user-modal-nim></strong></p>
                                </div>
                                <button class="admin-modal-close" type="button"
                                    data-close-user-modal aria-label="Tutup">×</button>
                            </div>
                            <div class="admin-user-fields admin-user-edit-fields">
                                <label>Nama
                                    <input data-user-field="nama" required>
                                </label>
                                <label>Email
                                    <input data-user-field="email" type="email">
                                </label>
                                <label>Divisi
                                    <input data-user-field="divisi">
                                </label>
                            </div>
                            <div id="adminModalActionMessage" class="message" role="status"></div>
                            <div class="admin-modal-actions">
                                <button class="btn-primary" type="button" data-save-user="">Simpan</button>
                                <button class="btn-secondary admin-reset-password" type="button" data-reset-user="">Reset sandi</button>
                                <button class="btn-danger" type="button" data-delete-user="">Hapus</button>
                                <button class="btn-promote" type="button" data-promote-user="">Jadikan admin</button>
                            </div>
                        </div>
                    </div>
                    <div id="adminMonthlyReportDialog" class="admin-modal hidden" role="dialog"
                        aria-modal="true" aria-labelledby="adminMonthlyReportTitle">
                        <form id="adminMonthlyReportForm" class="admin-modal-card">
                            <div class="admin-modal-header">
                                <div>
                                    <h3 id="adminMonthlyReportTitle">Export Laporan Kehadiran</h3>
                                    <p>Atur cakupan laporan untuk pembimbing.</p>
                                </div>
                                <button class="admin-modal-close" type="button"
                                    data-close-monthly-report aria-label="Tutup">×</button>
                            </div>
                            <div class="admin-report-filters">
                                <label for="adminReportMonth">Bulan laporan</label>
                                <input id="adminReportMonth" name="month" type="month" required>
                                <label for="adminReportDivision">Divisi</label>
                                <select id="adminReportDivision" name="division">
                                    <option value="">Semua divisi</option>
                                </select>
                                <label for="adminReportPerson">Peserta</label>
                                <select id="adminReportPerson" name="nim">
                                    <option value="">Semua peserta</option>
                                </select>
                                <p class="admin-report-help">Laporan mencakup hari kerja Senin-Jumat; hari libur nasional belum dikecualikan. Pada dialog cetak, pilih "Save as PDF" atau "Simpan sebagai PDF".</p>
                                <p id="adminReportMessage" class="message" role="status"></p>
                            </div>
                            <div class="admin-modal-actions">
                                <button class="btn-secondary" type="button" data-close-monthly-report>Batal</button>
                                <button id="btnGenerateMonthlyReport" class="btn-primary" type="submit">Export PDF</button>
                            </div>
                        </form>
                    </div>
                    <section id="adminMonthlyReportPrint" class="hidden" aria-hidden="true"></section>
                </main>
            </div>
        `;

        this.moveLogoutToSidebar("adminLogoutSlot", "admin-logout");

        const homeDateLine =
            document.getElementById("adminHomeDateLine");
        if (homeDateLine) {
            homeDateLine.textContent =
                `Halo Admin Magang KAI · ${this.formatAdminHomeDate(new Date())}`;
        }
        const reportMonth =
            document.getElementById("adminReportMonth");
        if (reportMonth) {
            const currentMonth = new Date(Date.now() + QR_WIB_OFFSET)
                .toISOString()
                .slice(0, 7);
            reportMonth.value = currentMonth;
            reportMonth.max = currentMonth;
        }

        const adminNavigation =
            content.querySelector(".admin-navigation");
        const setAdminView = (view) => {
            const panels = {
                home: "adminHome",
                participants: "adminParticipants",
                attendance: "adminAttendancePanel",
                leave: "adminLeaveManagement"
            };
            if (!panels[view]) return;

            Object.keys(panels).forEach((key) => {
                document.getElementById(panels[key])
                    .classList.toggle("hidden", key !== view);
            });
            adminNavigation.querySelectorAll("[data-admin-view]").forEach((item) => {
                const isActive = item.dataset.adminView === view;
                item.classList.toggle("is-active", isActive);
                if (isActive) {
                    item.setAttribute("aria-current", "page");
                } else {
                    item.removeAttribute("aria-current");
                }
            });

            if (view === "home") {
                const dateInput = document.getElementById("adminAttendanceDate");
                const today = new Date(Date.now() + QR_WIB_OFFSET)
                    .toISOString()
                    .slice(0, 10);
                if (dateInput && dateInput.value !== today) {
                    dateInput.value = today;
                    this.loadAdminDailyAttendance();
                }
            }
        };

        if (adminNavigation) {
            adminNavigation.addEventListener("click", (event) => {
                const button = event.target.closest("[data-admin-view]");
                if (button) setAdminView(button.dataset.adminView);
            });
        }

        const adminMain =
            content.querySelector(".admin-main");
        if (adminMain) {
            adminMain.addEventListener("click", (event) => {
                const button = event.target.closest("[data-admin-view]");
                if (button) setAdminView(button.dataset.adminView);
            });
        }

        const dashboardSearch =
            document.getElementById("adminDashboardSearch");
        if (dashboardSearch) {
            dashboardSearch.addEventListener("input", () => {
                this.setAdminDashboardSearch(dashboardSearch.value);
            });
        }

        const showQr =
            document.getElementById("btnAdminShowQr");
        if (showQr) {
            showQr.addEventListener("click", async () => {
                const qrCard = document.getElementById("adminHomeQrCard");
                if (qrCard) {
                    qrCard.scrollIntoView({ behavior: "smooth", block: "center" });
                }
                await this.generateAdminQrCodes(this.activeQrMode || "MASUK");
            });
        }

        const homeAttendanceStatus =
            document.getElementById("adminHomeAttendanceStatusFilter");
        if (homeAttendanceStatus) {
            homeAttendanceStatus.addEventListener(
                "change",
                () => this.renderAdminDailyAttendance()
            );
        }

        const recentLeaveRequests =
            document.getElementById("adminRecentLeaveRequests");
        if (recentLeaveRequests) {
            recentLeaveRequests.addEventListener("click", async (event) => {
                const button = event.target.closest("[data-admin-leave-evidence]");
                if (!button || button.disabled) return;
                await this.openLeaveEvidence(
                    Number(button.dataset.adminLeaveEvidence),
                    button,
                    "adminHomeLeaveMessage"
                );
            });
        }

        const reportDialog =
            document.getElementById("adminMonthlyReportDialog");
        const openReportButton =
            document.getElementById("btnOpenMonthlyReport");
        if (openReportButton && reportDialog) {
            openReportButton.addEventListener("click", () => {
                const message =
                    document.getElementById("adminReportMessage");
                message.textContent = "";
                message.classList.remove("error", "success");
                reportDialog.classList.remove("hidden");
                document.getElementById("adminReportMonth").focus();
            });
        }
        if (reportDialog) {
            reportDialog.addEventListener("click", (event) => {
                if (
                    event.target === reportDialog ||
                    event.target.closest("[data-close-monthly-report]")
                ) {
                    reportDialog.classList.add("hidden");
                }
            });
        }
        const reportForm =
            document.getElementById("adminMonthlyReportForm");
        if (reportForm) {
            reportForm.addEventListener("submit", (event) => {
                event.preventDefault();
                this.exportAdminMonthlyReport();
            });
        }


        const btnRefresh =
            document.getElementById(
                "btnAdminRefresh"
            );


        if (btnRefresh) {

            btnRefresh.addEventListener(
                "click",
                () => {

                    this.loadAdminHistory(
                        admin
                    );

                }
            );

        }

        const printHistory =
            document.getElementById("btnAdminPrintHistory");
        const downloadHistory =
            document.getElementById("btnAdminDownloadHistory");

        if (printHistory) {
            printHistory.addEventListener("click", () => window.print());
        }

        if (downloadHistory) {
            downloadHistory.addEventListener("click", () => {
                this.downloadAdminHistoryPeriod();
            });
        }

        const usersRefresh =
            document.getElementById("btnAdminUsersRefresh");

        if (usersRefresh) {
            usersRefresh.addEventListener(
                "click",
                () => this.loadAdminUsers()
            );
        }

        const userSearch =
            document.getElementById("adminUserSearch");
        if (userSearch) {
            userSearch.addEventListener("input", () => {
                this.setAdminDashboardSearch(userSearch.value);
            });
        }
        const userDivisionFilter =
            document.getElementById("adminUserDivisionFilter");
        if (userDivisionFilter) {
            userDivisionFilter.addEventListener("change", () => this.renderAdminUsers());
        }
        const reportDivisionFilter =
            document.getElementById("adminReportDivision");
        if (reportDivisionFilter) {
            reportDivisionFilter.addEventListener(
                "change",
                () => this.updateAdminReportFilters()
            );
        }

        const leaveRefresh =
            document.getElementById("btnAdminLeaveRefresh");
        if (leaveRefresh) {
            leaveRefresh.addEventListener(
                "click",
                () => this.loadAdminLeaveRequests()
            );
        }

        const dailyDate =
            document.getElementById("adminAttendanceDate");
        if (dailyDate) {
            const today = new Date(Date.now() + QR_WIB_OFFSET)
                .toISOString()
                .slice(0, 10);
            dailyDate.max = today;
            dailyDate.value = today;
        }

        const dailyRefresh =
            document.getElementById("btnAdminDailyRefresh");
        if (dailyRefresh) {
            dailyRefresh.addEventListener(
                "click",
                () => this.loadAdminDailyAttendance()
            );
        }

        const dailyStatusFilter =
            document.getElementById("adminAttendanceStatusFilter");
        if (dailyStatusFilter) {
            dailyStatusFilter.addEventListener(
                "change",
                () => this.renderAdminDailyAttendance()
            );
        }

        const correctionTable =
            document.getElementById("adminDailyAttendanceTable");
        const correctionModal =
            document.getElementById("adminAttendanceCorrectionModal");
        const correctionForm =
            document.getElementById("adminAttendanceCorrectionForm");
        const correctionMessage =
            document.getElementById("adminAttendanceCorrectionMessage");
        const correctionNim =
            document.getElementById("adminAttendanceCorrectionNim");
        const correctionDate =
            document.getElementById("adminAttendanceCorrectionDate");
        const correctionStatus =
            document.getElementById("adminAttendanceCorrectionStatus");
        const correctionReason =
            document.getElementById("adminAttendanceCorrectionReason");
        let correctionTrigger = null;
        if (
            correctionTable &&
            correctionModal &&
            correctionForm &&
            correctionMessage &&
            correctionNim &&
            correctionDate &&
            correctionStatus &&
            correctionReason
        ) {
            const closeCorrectionModal = () => {
                correctionModal.classList.add("hidden");
                if (correctionTrigger) {
                    correctionTrigger.focus();
                    correctionTrigger = null;
                }
            };

            correctionTable.addEventListener("click", (event) => {
                const button = event.target.closest("[data-correct-attendance]");
                if (!button) return;

                const record = (this.adminDailyAttendanceData?.records || [])
                    .find((item) =>
                        String(item.nim) === button.dataset.correctAttendance
                    );
                if (!record) return;

                correctionTrigger = button;
                correctionForm.reset();
                correctionNim.value = record.nim;
                correctionDate.value = record.tanggal;
                Array.from(correctionStatus.options).forEach((option) => {
                    if (option.value) {
                        option.disabled = option.value === record.status;
                    }
                });
                correctionStatus.value = "";
                document.getElementById("adminAttendanceCorrectionParticipant")
                    .textContent = `${record.nama} · ${record.nim}`;
                document.getElementById("adminAttendanceCorrectionCurrent")
                    .textContent = `Status saat ini: ${record.status}`;
                correctionMessage.textContent = "";
                correctionMessage.classList.remove("error", "success");
                correctionModal.classList.remove("hidden");
                correctionStatus.focus();
            });

            correctionModal.addEventListener("click", (event) => {
                if (
                    event.target === correctionModal ||
                    event.target.closest("[data-close-attendance-correction]")
                ) {
                    closeCorrectionModal();
                }
            });

            correctionForm.addEventListener("submit", async (event) => {
                event.preventDefault();
                if (!correctionForm.reportValidity()) return;

                const submitButton =
                    correctionForm.querySelector('button[type="submit"]');
                submitButton.disabled = true;
                correctionMessage.textContent = "Menyimpan koreksi...";
                correctionMessage.classList.remove("error", "success");

                try {
                    const result = await apiRequest(
                        "correct_attendance_status",
                        {
                            nim: correctionNim.value,
                            date: correctionDate.value,
                            status: correctionStatus.value,
                            reason: correctionReason.value.trim()
                        }
                    );
                    if (!result || !result.status) {
                        throw new Error(
                            result && result.message
                                ? result.message
                                : "Koreksi status gagal disimpan."
                        );
                    }

                    correctionModal.classList.add("hidden");
                    correctionForm.reset();
                    correctionTrigger = null;
                    const refreshed = await this.loadAdminDailyAttendance();
                    const dailyMessage =
                        document.getElementById("adminDailyAttendanceMessage");
                    if (dailyMessage) {
                        dailyMessage.textContent = refreshed
                            ? result.message
                            : "Koreksi tersimpan, tetapi riwayat gagal dimuat ulang. Klik Tampilkan untuk mencoba lagi.";
                        dailyMessage.classList.toggle("success", refreshed);
                        dailyMessage.classList.toggle("error", !refreshed);
                    }
                } catch (error) {
                    correctionMessage.textContent =
                        error.message || "Koreksi status gagal disimpan.";
                    correctionMessage.classList.add("error");
                } finally {
                    submitButton.disabled = false;
                }
            });
        }

        const adminLeaveRequests =
            document.getElementById("adminLeaveRequests");
        if (adminLeaveRequests) {
            adminLeaveRequests.addEventListener("click", async (event) => {
                const button = event.target.closest(
                    "[data-review-leave], [data-admin-leave-evidence]"
                );
                if (!button || button.disabled) return;

                if (button.hasAttribute("data-admin-leave-evidence")) {
                    await this.openLeaveEvidence(
                        Number(button.dataset.adminLeaveEvidence),
                        button
                    );
                    return;
                }

                const decision = button.dataset.leaveDecision;
                const requestId = Number(button.dataset.reviewLeave);
                const approved = decision === "approved";
                if (!window.confirm(
                    approved
                        ? "Setujui pengajuan izin ini?"
                        : "Tolak pengajuan izin ini?"
                )) {
                    return;
                }
                const adminNote = window.prompt(
                    "Catatan untuk user (opsional):",
                    ""
                );
                if (adminNote === null) return;

                const message = document.getElementById("adminLeaveMessage");
                button.disabled = true;
                message.classList.remove("error", "success");
                message.textContent = "Memproses pengajuan izin...";
                try {
                    const result = await apiRequest("review_leave_request", {
                        id: requestId,
                        decision: decision,
                        adminNote: adminNote.trim()
                    });
                    if (!result || !result.status) {
                        throw new Error(
                            result && result.message
                                ? result.message
                                : "Pengajuan izin gagal diproses."
                        );
                    }
                    message.textContent = result.message;
                    message.classList.add("success");
                    await this.loadAdminLeaveRequests();
                    await this.loadAdminHistory(admin);
                    await this.loadAdminDailyAttendance();
                } catch (error) {
                    message.textContent =
                        error.message || "Pengajuan izin gagal diproses.";
                    message.classList.add("error");
                    button.disabled = false;
                }
            });
        }

        const adminUsers =
            document.getElementById("adminUsers");

        if (adminUsers && adminMain) {
            adminMain.addEventListener("click", async (event) => {
                const resetDeviceButton = event.target.closest("[data-reset-device]");
                if (resetDeviceButton) {
                    const nim = resetDeviceButton.dataset.resetDevice;
                    if (!window.confirm(
                        `Reset perangkat akun NIM ${nim}? Sesi akun akan berakhir dan user harus login dari perangkat yang akan digunakan.`
                    )) {
                        return;
                    }

                    const message = adminMain.querySelector("#adminUsersMessage");
                    message.classList.remove("error", "success");
                    message.textContent = "Mereset perangkat akun...";
                    resetDeviceButton.disabled = true;
                    try {
                        const result = await apiRequest("reset_user_device", { nim: nim });
                        if (!result || !result.status) {
                            throw new Error(
                                result && result.message
                                    ? result.message
                                    : "Reset perangkat gagal."
                            );
                        }
                        message.textContent = result.message;
                        message.classList.add("success");
                        await this.loadAdminUsers();
                        await this.loadAdminDailyAttendance();
                    } catch (error) {
                        message.textContent = this.getAdminApiErrorMessage(
                            error,
                            "Reset perangkat gagal."
                        );
                        message.classList.add("error");
                        resetDeviceButton.disabled = false;
                    }
                    return;
                }

                const editButton = event.target.closest("[data-edit-user]");
                if (editButton) {
                    const row = editButton.closest("[data-user-nim]");
                    const modal = adminMain.querySelector("#adminUserEditModal");
                    if (!row || !modal) return;
                    const nim = row.dataset.userNim;
                    const isAdmin = row.dataset.userRole === "admin";
                    modal.querySelector('[data-user-field="nama"]').value = row.dataset.userNama;
                    modal.querySelector('[data-user-field="email"]').value = row.dataset.userEmail;
                    modal.querySelector('[data-user-field="divisi"]').value = row.dataset.userDivisi;
                    modal.querySelector("[data-user-modal-nim]").textContent = nim;
                    const actionMessage =
                        modal.querySelector("#adminModalActionMessage");
                    actionMessage.textContent = "";
                    actionMessage.classList.remove("error", "success");
                    modal.querySelectorAll(
                        "[data-save-user], [data-reset-user], [data-delete-user], [data-promote-user]"
                    ).forEach((action) => {
                        const actionName = action.hasAttribute("data-save-user")
                            ? "saveUser"
                            : action.hasAttribute("data-reset-user")
                                ? "resetUser"
                                : action.hasAttribute("data-delete-user")
                                    ? "deleteUser"
                                    : "promoteUser";
                        action.dataset[actionName] = nim;
                        action.disabled = isAdmin;
                    });
                    modal.querySelectorAll("[data-user-field]").forEach((field) => {
                        field.disabled = isAdmin;
                    });
                    modal.classList.remove("hidden");
                    modal.querySelector('[data-user-field="nama"]').focus();
                    return;
                }

                const closeButton = event.target.closest("[data-close-user-modal]");
                if (closeButton) {
                    adminMain.querySelector("#adminUserEditModal").classList.add("hidden");
                    return;
                }
                if (event.target.id === "adminUserEditModal") {
                    event.target.classList.add("hidden");
                    return;
                }

                const button = event.target.closest(
                    "[data-reset-user], [data-save-user], [data-delete-user], [data-promote-user]"
                );

                if (!button || button.disabled) {
                    return;
                }

                const nim =
                    button.dataset.resetUser ||
                    button.dataset.saveUser ||
                    button.dataset.deleteUser ||
                    button.dataset.promoteUser;

                const resultContainer =
                    adminMain.querySelector("#adminModalActionMessage");
                resultContainer.classList.remove("error", "success");
                button.disabled = true;

                try {
                    if (button.hasAttribute("data-promote-user")) {
                        if (!window.confirm(
                            `Jadikan NIM ${nim} sebagai admin? Akun ini dapat mengelola akun dan data absensi, dan harus login kembali.`
                        )) {
                            button.disabled = false;
                            return;
                        }
                        const result = await apiRequest("promote_user", { nim: nim });
                        if (!result || !result.status) {
                            throw new Error(
                                result && result.message
                                    ? result.message
                                    : "Akun gagal dijadikan admin."
                            );
                        }
                        resultContainer.textContent = result.message;
                        resultContainer.classList.add("success");
                        await this.loadAdminUsers();
                        await this.loadAdminDailyAttendance();
                        adminMain.querySelectorAll(
                            "#adminUserEditModal [data-user-field], #adminUserEditModal .admin-modal-actions button"
                        ).forEach((control) => {
                            control.disabled = true;
                        });
                        return;
                    }

                    if (button.hasAttribute("data-save-user")) {
                        const row = button.closest("[data-user-row]");
                        const invalidField = Array.from(
                            row.querySelectorAll("[data-user-field]")
                        ).find((field) => !field.checkValidity());
                        if (invalidField) {
                            invalidField.reportValidity();
                            button.disabled = false;
                            return;
                        }
                        const getField = (field) =>
                            row.querySelector(`[data-user-field="${field}"]`).value.trim();
                        const result = await apiRequest("update_user", {
                            nim: nim,
                            nama: getField("nama"),
                            email: getField("email"),
                            divisi: getField("divisi")
                        });
                        if (!result || !result.status) {
                            throw new Error(result && result.message || "Perubahan akun gagal disimpan.");
                        }
                        resultContainer.textContent = result.message;
                        resultContainer.classList.add("success");
                        await this.loadAdminUsers();
                        await this.loadAdminDailyAttendance();
                        button.disabled = false;
                        return;
                    }

                    if (button.hasAttribute("data-delete-user")) {
                        if (!window.confirm(
                            `Hapus akun NIM ${nim}? Riwayat absensinya tetap disimpan.`
                        )) {
                            button.disabled = false;
                            return;
                        }
                        const result = await apiRequest("delete_user", { nim: nim });
                        if (!result || !result.status) {
                            throw new Error(result && result.message || "Penghapusan akun gagal.");
                        }
                        resultContainer.textContent = result.message;
                        resultContainer.classList.add("success");
                        await this.loadAdminUsers();
                        await this.loadAdminDailyAttendance();
                        await this.loadAdminHistory(admin);
                        adminMain.querySelectorAll(
                            "#adminUserEditModal [data-user-field], #adminUserEditModal .admin-modal-actions button"
                        ).forEach((control) => {
                            control.disabled = true;
                        });
                        return;
                    }

                    if (!window.confirm(
                        `Buat sandi sementara baru untuk NIM ${nim}? Sandi lama tidak akan berlaku.`
                    )) {
                        button.disabled = false;
                        return;
                    }

                    resultContainer.textContent = "Membuat sandi sementara...";
                    const result =
                        await apiRequest("reset_password", { nim: nim });

                    if (
                        !result ||
                        !result.status ||
                        !result.temporaryPassword
                    ) {
                        throw new Error(
                            result && result.message
                                ? result.message
                                : "Reset sandi gagal."
                        );
                    }

                    resultContainer.classList.add("success");
                    resultContainer.innerHTML = `
                        <p>${this.escape(result.message)}</p>
                        <p>Sandi sementara untuk NIM ${this.escape(nim)}:</p>
                        <code class="temporary-password">${this.escape(result.temporaryPassword)}</code>
                        <p>Salin dan sampaikan secara pribadi kepada user. Sandi ini hanya ditampilkan sekarang.</p>
                    `;
                    await this.loadAdminUsers();
                    button.disabled = false;
                } catch (error) {
                    resultContainer.textContent =
                        this.getAdminApiErrorMessage(error, "Aksi akun gagal.");
                    resultContainer.classList.add("error");
                    button.disabled = false;
                }
            });
        }


        const btnShowQrMasuk =
            document.getElementById(
                "btnShowQrMasuk"
            );

        const btnShowQrPulang =
            document.getElementById(
                "btnShowQrPulang"
            );


        if (btnShowQrMasuk) {

            btnShowQrMasuk.addEventListener(
                "click",
                () => {

                    this.generateAdminQrCodes(
                        "MASUK"
                    );

                }
            );

        }


        if (btnShowQrPulang) {

            btnShowQrPulang.addEventListener(
                "click",
                () => {

                    this.generateAdminQrCodes(
                        "PULANG"
                    );

                }
            );

        }


        this.startAdminQrClock();


        await this.generateAdminQrCodes(
            "MASUK"
        );


        await this.loadAdminHistory(
            admin
        );

        await this.loadAdminUsers();
        await this.loadAdminLeaveRequests();
        await this.loadAdminDailyAttendance();

    },


    loadAdminDailyAttendance: async function () {
        const dateInput =
            document.getElementById("adminAttendanceDate");
        const message =
            document.getElementById("adminDailyAttendanceMessage");
        const table =
            document.getElementById("adminDailyAttendanceTable");
        const summary =
            document.getElementById("adminDailyAttendanceSummary");
        if (!dateInput || !table || !summary) return;

        message.textContent = "";
        message.classList.remove("error");
        table.textContent = "Memuat riwayat kehadiran...";
        summary.innerHTML = "";

        try {
            const result = await apiRequest("riwayat_harian", {
                date: dateInput.value
            });
            if (!result || !result.status) {
                throw new Error(
                    result && result.message
                        ? result.message
                        : "Riwayat kehadiran gagal dimuat."
                );
            }

            this.adminDailyAttendanceData = result;
            message.textContent = result.isWorkday
                ? "Hari kerja. User terdaftar tanpa catatan Hadir, Izin, atau Sakit dihitung Alpha. Hari libur nasional belum dikecualikan."
                : "Akhir pekan. Alpha tidak dihitung; status ditampilkan sebagai Libur.";
            this.renderAdminDailyAttendance();
            return true;
        } catch (error) {
            this.adminDailyAttendanceData = null;
            summary.innerHTML = "";
            table.innerHTML = `
                <p class="error">${this.escape(
                    this.getAdminApiErrorMessage(
                        error,
                        "Riwayat kehadiran gagal dimuat."
                    )
                )}</p>
            `;
            const homeTable =
                document.getElementById("adminHomeDailyAttendanceTable");
            if (homeTable) {
                homeTable.innerHTML = `
                    <p class="error">${this.escape(
                        this.getAdminApiErrorMessage(
                            error,
                            "Kehadiran hari ini gagal dimuat."
                        )
                    )}</p>
                `;
            }
            this.renderAdminHomeStats();
            return false;
        }
    },

    renderAdminDailyAttendance: function () {
        const data = this.adminDailyAttendanceData;
        const summaryContainer =
            document.getElementById("adminDailyAttendanceSummary");
        const tableContainer =
            document.getElementById("adminDailyAttendanceTable");
        const statusFilter =
            document.getElementById("adminAttendanceStatusFilter");
        const homeTable =
            document.getElementById("adminHomeDailyAttendanceTable");
        const homeStatusFilter =
            document.getElementById("adminHomeAttendanceStatusFilter");
        if (!data) return;

        const labels = ["Hadir", "Izin", "Sakit", "Alpha"];
        if (summaryContainer) {
            summaryContainer.innerHTML = labels.map((status) => `
                <div class="attendance-summary-card status-${status.toLowerCase()}">
                    <strong>${Number((data.summary || {})[status] || 0)}</strong>
                    <span>${status}</span>
                </div>
            `).join("");
        }

        const allRecords = Array.isArray(data.records) ? data.records : [];
        const searchInput =
            document.getElementById("adminDashboardSearch");
        const searchTerm = searchInput
            ? searchInput.value.trim().toLocaleLowerCase("id")
            : "";
        const matchesSearch = (record) =>
            !searchTerm ||
            String(record.nim || "").toLocaleLowerCase("id").includes(searchTerm) ||
            String(record.nama || "").toLocaleLowerCase("id").includes(searchTerm);

        if (tableContainer && statusFilter) {
            const selectedStatus = statusFilter.value;
            this.renderAdminAttendanceTable(
                tableContainer,
                allRecords.filter((record) =>
                    (selectedStatus === "Semua" || record.status === selectedStatus) &&
                    matchesSearch(record)
                ),
                undefined,
                data.isWorkday,
                true
            );
        }
        if (homeTable && homeStatusFilter) {
            const selectedStatus = homeStatusFilter.value;
            this.renderAdminAttendanceTable(
                homeTable,
                allRecords.filter((record) =>
                    (selectedStatus === "Semua" || record.status === selectedStatus) &&
                    matchesSearch(record)
                ),
                5
            );
        }

        const note =
            document.getElementById("adminHomeAttendanceNote");
        if (note) {
            note.textContent = data.isWorkday
                ? "Alpha dihitung pada hari kerja. Gunakan filter untuk melihat semua status."
                : "Akhir pekan — status kehadiran ditampilkan sebagai Libur.";
        }
        this.renderAdminHomeStats();
    },

    renderAdminAttendanceTable: function (container, records, limit, canCorrect, showDevice) {
        if (!container) return;
        if (!records.length) {
            container.innerHTML =
                '<p class="empty">Tidak ada data untuk pencarian atau filter ini.</p>';
            return;
        }
        const visibleRecords = Number.isInteger(limit)
            ? records.slice(0, limit)
            : records;
        const tableRows = visibleRecords.map((record) => `
            <tr>
                <td>${this.escape(record.nim)}</td>
                <td>${this.escape(record.nama)}</td>
                <td>${this.escape(record.divisi || "-")}</td>
                ${showDevice
                    ? `<td>${this.escape(record.deviceLabel || "Belum terikat")}</td>`
                    : ""}
                <td>${this.escape(record.jamMasuk || "-")}</td>
                <td>${this.escape(record.jamPulang || "-")}</td>
                <td>
                    <span class="attendance-status status-${String(record.status || "").toLowerCase().replace(/[^a-z]/g, "")}">
                        ${this.escape(record.status)}
                    </span>
                    ${canCorrect && record.correctionReason
                        ? `<small class="attendance-correction-note">
                            Alasan: ${this.escape(record.correctionReason)}
                            <span>Dikoreksi oleh admin</span>
                        </small>`
                        : ""}
                    ${canCorrect && ["Hadir", "Izin", "Sakit", "Alpha"].includes(record.status)
                        ? `<button class="admin-attendance-correction-button" type="button"
                            data-correct-attendance="${this.escape(record.nim)}">
                            Ubah status
                        </button>`
                        : ""}
                </td>
            </tr>
        `).join("");
        const countLabel = Number.isInteger(limit)
            ? `<p class="admin-home-table-count">Menampilkan ${visibleRecords.length} dari ${records.length} peserta</p>`
            : "";

        container.innerHTML = `
            <div class="table-wrapper">
                <table>
                    <thead>
                        <tr>
                            <th>NIM</th>
                            <th>Nama</th>
                            <th>Divisi</th>
                            ${showDevice ? "<th>Perangkat Login</th>" : ""}
                            <th>Masuk</th>
                            <th>Pulang</th>
                            <th>Status</th>
                        </tr>
                    </thead>
                    <tbody>${tableRows}</tbody>
                </table>
            </div>
            ${countLabel}
        `;
    },

    renderAdminHomeStats: function () {
        const total =
            document.getElementById("adminTotal");
        const present =
            document.getElementById("adminTodayPresent");
        const leave =
            document.getElementById("adminTodayLeave");
        const absent =
            document.getElementById("adminTodayAbsent");
        const hasAttendanceData = Boolean(this.adminDailyAttendanceData);
        const summary = hasAttendanceData
            ? this.adminDailyAttendanceData.summary || {}
            : null;
        const internCount = this.adminUsersData.filter(
            (user) => user.role !== "admin"
        ).length;

        if (total) {
            total.textContent = this.adminUsersLoaded ? internCount : "—";
        }
        if (present) {
            present.textContent = summary ? Number(summary.Hadir || 0) : "—";
        }
        if (leave) {
            leave.textContent = summary
                ? Number(summary.Izin || 0) + Number(summary.Sakit || 0)
                : "—";
        }
        if (absent) {
            absent.textContent = summary ? Number(summary.Alpha || 0) : "—";
        }
    },

    setAdminDashboardSearch: function (value) {
        const searchInput =
            document.getElementById("adminDashboardSearch");
        const userSearch =
            document.getElementById("adminUserSearch");
        if (searchInput && searchInput.value !== value) {
            searchInput.value = value;
        }
        if (userSearch && userSearch.value !== value) {
            userSearch.value = value;
        }
        this.renderAdminUsers();
        this.renderAdminHomeParticipants();
        this.renderAdminDailyAttendance();
    },

    renderAdminHomeParticipants: function () {
        const container =
            document.getElementById("adminHomeParticipants");
        if (!container) return;
        if (!this.adminUsersLoaded) {
            container.innerHTML = '<p class="empty">Data peserta belum tersedia.</p>';
            return;
        }

        const searchInput =
            document.getElementById("adminDashboardSearch");
        const searchTerm = searchInput
            ? searchInput.value.trim().toLocaleLowerCase("id")
            : "";
        const filteredUsers = this.adminUsersData.filter((user) =>
            !searchTerm ||
            String(user.nim || "").toLocaleLowerCase("id").includes(searchTerm) ||
            String(user.nama || "").toLocaleLowerCase("id").includes(searchTerm)
        );
        if (!filteredUsers.length) {
            container.innerHTML = '<p class="empty">Tidak ada peserta yang cocok.</p>';
            return;
        }
        const visibleUsers = filteredUsers.slice(0, 4);
        const rows = visibleUsers.map((user) => {
            const isAdmin = user.role === "admin";
            return `
                <tr data-user-row data-user-nim="${this.escape(user.nim)}"
                    data-user-role="${this.escape(user.role || "user")}"
                    data-user-nama="${this.escape(user.nama || "")}"
                    data-user-email="${this.escape(user.email || "")}"
                    data-user-divisi="${this.escape(user.divisi || "")}">
                    <td>${this.escape(user.nama)}</td>
                    <td>${this.escape(user.nim)}</td>
                    <td>${this.escape(user.email || "-")}</td>
                    <td>${this.escape(user.divisi || "-")}</td>
                    <td><span class="admin-user-role${isAdmin ? " is-admin" : ""}">${isAdmin ? "Admin" : "User"}</span></td>
                    <td>${isAdmin
                        ? '<span class="admin-user-readonly">—</span>'
                        : `<button class="admin-user-edit" type="button" data-edit-user="${this.escape(user.nim)}">Edit</button>`
                    }</td>
                </tr>
            `;
        }).join("");
        container.innerHTML = `
            <div class="table-wrapper admin-home-participant-table">
                <table>
                    <thead>
                        <tr><th>Nama</th><th>NIM</th><th>Email</th><th>Divisi</th><th>Role</th><th>Aksi</th></tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
            <p class="admin-home-table-count">Menampilkan ${visibleUsers.length} dari ${filteredUsers.length} peserta yang cocok.</p>
        `;
    },

    formatAdminHomeDate: function (date) {
        return new Intl.DateTimeFormat("id-ID", {
            weekday: "long",
            day: "numeric",
            month: "long",
            year: "numeric",
            timeZone: "Asia/Jakarta"
        }).format(date);
    },

    formatAdminDate: function (value) {
        const date = new Date(`${value}T00:00:00Z`);
        if (Number.isNaN(date.getTime())) return value || "-";
        return new Intl.DateTimeFormat("id-ID", {
            day: "numeric",
            month: "short",
            year: "numeric",
            timeZone: "Asia/Jakarta"
        }).format(date);
    },

    updateAdminReportFilters: function () {
        const divisionFilter =
            document.getElementById("adminReportDivision");
        const personFilter =
            document.getElementById("adminReportPerson");
        if (!divisionFilter || !personFilter) return;

        const selectedDivision = divisionFilter.value;
        const selectedPerson = personFilter.value;
        const participants = this.adminUsersData.filter(
            (user) => user.role !== "admin"
        );
        const divisions = Array.from(new Set(
            participants.map((user) => String(user.divisi || "").trim())
                .filter(Boolean)
        )).sort((first, second) => first.localeCompare(second, "id"));
        divisionFilter.innerHTML = `
            <option value="">Semua divisi</option>
            ${divisions.map((division) =>
                `<option value="${this.escape(division)}">${this.escape(division)}</option>`
            ).join("")}
        `;
        if (divisions.includes(selectedDivision)) {
            divisionFilter.value = selectedDivision;
        }

        const filteredParticipants = participants
            .filter((user) =>
                !divisionFilter.value ||
                String(user.divisi || "").trim() === divisionFilter.value
            )
            .sort((first, second) =>
                String(first.nama || "").localeCompare(String(second.nama || ""), "id")
            );
        personFilter.innerHTML = `
            <option value="">Semua peserta</option>
            ${filteredParticipants.map((user) =>
                `<option value="${this.escape(user.nim)}">${this.escape(user.nama)} (${this.escape(user.nim)})</option>`
            ).join("")}
        `;
        if (filteredParticipants.some((user) => user.nim === selectedPerson)) {
            personFilter.value = selectedPerson;
        }
    },

    exportAdminMonthlyReport: async function () {
        const form =
            document.getElementById("adminMonthlyReportForm");
        const dialog =
            document.getElementById("adminMonthlyReportDialog");
        const monthInput =
            document.getElementById("adminReportMonth");
        const divisionFilter =
            document.getElementById("adminReportDivision");
        const personFilter =
            document.getElementById("adminReportPerson");
        const button =
            document.getElementById("btnGenerateMonthlyReport");
        const message =
            document.getElementById("adminReportMessage");
        if (!form || !dialog || !monthInput || !divisionFilter || !personFilter || !button || !message) {
            throw new Error("Form ekspor laporan tidak tersedia.");
        }
        if (!form.reportValidity()) return;

        message.textContent = "Menyiapkan data laporan...";
        message.classList.remove("error", "success");
        button.disabled = true;

        try {
            const result = await apiRequest("laporan_bulanan", {
                month: monthInput.value
            });
            if (!result || !result.status || !Array.isArray(result.records)) {
                throw new Error(
                    result && result.message
                        ? result.message
                        : "Data laporan bulanan tidak dapat dimuat."
                );
            }

            const selectedDivision = divisionFilter.value;
            const selectedPerson = personFilter.value;
            const records = result.records.filter((record) =>
                (!selectedDivision || record.divisi === selectedDivision) &&
                (!selectedPerson || record.nim === selectedPerson)
            );
            if (!records.length) {
                message.textContent =
                    "Tidak ada data kehadiran untuk pilihan filter ini.";
                message.classList.add("error");
                return;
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
            const report = {
                month: result.month,
                through: result.through,
                division: divisionFilter.selectedOptions[0].textContent,
                person: personFilter.selectedOptions[0].textContent,
                summary: summary,
                participantCount: new Set(records.map((record) => record.nim)).size,
                records: records
            };

            const printContainer =
                document.getElementById("adminMonthlyReportPrint");
            if (!printContainer) {
                throw new Error("Area cetak laporan tidak tersedia.");
            }
            printContainer.innerHTML =
                this.renderAdminMonthlyReportPrint(report);
            printContainer.classList.remove("hidden");
            dialog.classList.add("hidden");
            const originalTitle = document.title;
            const filenameParts = [
                "Laporan-Absensi-Magang",
                report.month,
                selectedDivision || "Semua-Divisi",
                selectedPerson || "Semua-Peserta"
            ];
            document.title = filenameParts.join("-");
            document.body.classList.add("printing-admin-monthly-report");
            try {
                window.print();
            } finally {
                document.body.classList.remove("printing-admin-monthly-report");
                printContainer.classList.add("hidden");
                document.title = originalTitle;
            }

            dialog.classList.remove("hidden");
            message.textContent =
                "Ekspor selesai. Pilih Save as PDF pada dialog cetak untuk menyimpan berkas.";
            message.classList.add("success");
        } catch (error) {
            message.textContent =
                this.getAdminApiErrorMessage(
                    error,
                    "Laporan PDF gagal dibuat."
                );
            message.classList.add("error");
            dialog.classList.remove("hidden");
        } finally {
            button.disabled = false;
        }
    },

    renderAdminMonthlyReportPrint: function (report) {
        const monthDate = new Date(`${report.month}-01T00:00:00Z`);
        const monthLabel = new Intl.DateTimeFormat("id-ID", {
            month: "long",
            year: "numeric",
            timeZone: "Asia/Jakarta"
        }).format(monthDate);
        const rows = report.records.map((record) => `
            <tr>
                <td>${this.escape(this.formatAdminDate(record.tanggal))}</td>
                <td>${this.escape(record.nim)}</td>
                <td>${this.escape(record.nama)}</td>
                <td>${this.escape(record.divisi || "-")}</td>
                <td>${this.escape(record.jamMasuk || "-")}</td>
                <td>${this.escape(record.jamPulang || "-")}</td>
                <td>${this.escape(record.status)}</td>
            </tr>
        `).join("");
        return `
            <header class="admin-report-print-header">
                <h1>Laporan Kehadiran Mahasiswa Magang</h1>
                <p>PT KAI Divre II Sumbar</p>
                <div class="admin-report-print-meta">
                    <span><strong>Periode:</strong> ${this.escape(monthLabel)} (s.d. ${this.escape(this.formatAdminDate(report.through))})</span>
                    <span><strong>Divisi:</strong> ${this.escape(report.division)}</span>
                    <span><strong>Peserta:</strong> ${this.escape(report.person)}</span>
                    <span><strong>Dicetak:</strong> ${this.escape(this.formatAdminHomeDate(new Date()))}</span>
                </div>
            </header>
            <div class="admin-report-print-summary">
                <span>Peserta: <strong>${report.participantCount}</strong></span>
                <span>Hadir: <strong>${report.summary.Hadir}</strong></span>
                <span>Izin: <strong>${report.summary.Izin}</strong></span>
                <span>Sakit: <strong>${report.summary.Sakit}</strong></span>
                <span>Alpha: <strong>${report.summary.Alpha}</strong></span>
            </div>
            <table class="admin-report-print-table">
                <thead>
                    <tr>
                        <th>Tanggal</th>
                        <th>NIM</th>
                        <th>Nama</th>
                        <th>Divisi</th>
                        <th>Masuk</th>
                        <th>Pulang</th>
                        <th>Status</th>
                    </tr>
                </thead>
                <tbody>${rows}</tbody>
            </table>
            <p class="admin-report-print-note">Alpha dihitung pada hari kerja Senin-Jumat. Hari libur nasional belum dikecualikan dari perhitungan.</p>
            <footer class="admin-report-signatures">
                <div><span>Mengetahui,</span><strong>Pembimbing</strong><i></i><span>Nama dan tanda tangan</span></div>
                <div><span>Disusun oleh,</span><strong>Admin Magang KAI</strong><i></i><span>Nama dan tanda tangan</span></div>
            </footer>
        `;
    },

    loadAdminLeaveRequests: async function () {
        const container =
            document.getElementById("adminLeaveRequests");
        const homeContainer =
            document.getElementById("adminRecentLeaveRequests");
        if (!container && !homeContainer) return;

        if (container) container.textContent = "Memuat pengajuan izin...";
        if (homeContainer) homeContainer.textContent = "Memuat pengajuan izin...";
        try {
            const result = await apiRequest("list_leave_requests");
            if (!result || !result.status) {
                throw new Error(
                    result && result.message
                        ? result.message
                        : "Pengajuan izin gagal dimuat."
                );
            }
            this.adminLeaveRequestsData = result.requests || [];
            this.renderAdminLeaveRequests();
        } catch (error) {
            this.adminLeaveRequestsData = [];
            const errorMessage = this.escape(
                error.message || "Pengajuan izin gagal dimuat."
            );
            if (container) {
                container.innerHTML = `<p class="error">${errorMessage}</p>`;
            }
            if (homeContainer) {
                homeContainer.innerHTML = `<p class="error">${errorMessage}</p>`;
            }
        }
    },

    renderAdminLeaveRequests: function () {
        const container =
            document.getElementById("adminLeaveRequests");
        const homeContainer =
            document.getElementById("adminRecentLeaveRequests");
        const requests = this.adminLeaveRequestsData;
        if (container) {
            if (!requests.length) {
                container.innerHTML = '<p class="empty">Belum ada pengajuan izin.</p>';
            } else {
                container.innerHTML = `
                <div class="table-wrapper">
                    <table>
                        <thead>
                            <tr>
                                <th>NIM</th>
                                <th>Nama</th>
                                <th>Tanggal</th>
                                <th>Jenis</th>
                                <th>Alasan</th>
                                <th>Status</th>
                                <th>Catatan</th>
                                <th>Bukti</th>
                                <th>Aksi</th>
                            </tr>
                        </thead>
                        <tbody>${requests.map((request) => {
                            const id = Number(request.id);
                            const isPending = request.status === "pending";
                            return `
                                <tr>
                                    <td>${this.escape(request.nim)}</td>
                                    <td>${this.escape(request.nama)}</td>
                                    <td>${this.escape(request.date)}</td>
                                    <td>${request.type === "sakit" ? "Sakit" : "Keperluan"}</td>
                                    <td>${this.escape(request.reason)}</td>
                                    <td>${this.escape(this.getLeaveStatusLabel(request.status))}</td>
                                    <td>${this.escape(request.adminNote || "-")}</td>
                                    <td>${request.hasEvidence
                                        ? `<button class="btn-secondary" type="button"
                                            data-admin-leave-evidence="${id}">Lihat</button>`
                                        : "-"}</td>
                                    <td>${isPending
                                        ? `<div class="admin-user-actions">
                                            <button class="btn-primary" type="button"
                                                data-review-leave="${id}"
                                                data-leave-decision="approved">Setujui</button>
                                            <button class="btn-danger" type="button"
                                                data-review-leave="${id}"
                                                data-leave-decision="rejected">Tolak</button>
                                        </div>`
                                        : "-"}</td>
                                </tr>
                            `;
                        }).join("")}</tbody>
                    </table>
                </div>
            `;
            }
        }

        if (!homeContainer) return;
        if (!requests.length) {
            homeContainer.innerHTML =
                '<p class="empty admin-home-empty">Belum ada pengajuan izin.</p>';
            return;
        }
        const recentRequests = [...requests].sort((left, right) =>
            Date.parse(right.createdAt || `${right.date}T00:00:00Z`) -
            Date.parse(left.createdAt || `${left.date}T00:00:00Z`)
        ).slice(0, 3);
        homeContainer.innerHTML = recentRequests.map((request) => `
            <article class="admin-recent-leave-card">
                <div class="admin-recent-leave-heading">
                    <div>
                        <strong>${this.escape(request.nama)} · ${this.escape(request.nim)}</strong>
                        <span>${this.escape(this.formatAdminDate(request.date))} · ${request.type === "sakit" ? "Sakit" : "Keperluan"}</span>
                    </div>
                    <span class="admin-leave-status status-${this.escape(request.status)}">
                        ${this.escape(this.getLeaveStatusLabel(request.status))}
                    </span>
                </div>
                <p>${this.escape(request.reason || "-")}</p>
                ${request.adminNote
                    ? `<p class="admin-recent-leave-note">Catatan admin: ${this.escape(request.adminNote)}</p>`
                    : ""}
                ${request.hasEvidence
                    ? `<button class="btn-secondary admin-evidence-button" type="button"
                        data-admin-leave-evidence="${Number(request.id)}">Lihat bukti</button>`
                    : '<span class="admin-no-evidence">Tidak ada bukti terlampir</span>'
                }
            </article>
        `).join("");
    },

    loadAdminUsers: async function () {

        const container =
            document.getElementById("adminUsers");

        if (!container) {
            return;
        }

        container.textContent = "Memuat akun user...";

        try {
            const result =
                await apiRequest("list_users");

            if (!result || !result.status) {
                throw new Error(
                    result && result.message
                        ? result.message
                        : "Daftar akun gagal dimuat."
                );
            }

            const users = result.users || [];
            this.adminUsersData = users;
            this.adminUsersLoaded = true;
            const divisionFilter =
                document.getElementById("adminUserDivisionFilter");
            if (divisionFilter) {
                const selectedDivision = divisionFilter.value;
                const divisions = Array.from(new Set(
                    users.map((user) => String(user.divisi || "").trim())
                        .filter(Boolean)
                )).sort((first, second) => first.localeCompare(second, "id"));
                divisionFilter.innerHTML = `
                    <option value="">Semua divisi</option>
                    ${divisions.map((division) =>
                        `<option value="${this.escape(division)}">${this.escape(division)}</option>`
                    ).join("")}
                `;
                if (divisions.includes(selectedDivision)) {
                    divisionFilter.value = selectedDivision;
                }
            }

            this.updateAdminReportFilters();
            this.renderAdminUsers();
            this.renderAdminHomeParticipants();
            this.renderAdminHomeStats();
        } catch (error) {
            this.adminUsersData = [];
            this.adminUsersLoaded = false;
            container.innerHTML = `
                <p class="error">${this.escape(
                    this.getAdminApiErrorMessage(error, "Daftar akun gagal dimuat.")
                )}</p>
            `;
            const homeParticipants =
                document.getElementById("adminHomeParticipants");
            if (homeParticipants) {
                homeParticipants.innerHTML = `<p class="error">${this.escape(
                    this.getAdminApiErrorMessage(error, "Data peserta gagal dimuat.")
                )}</p>`;
            }
            this.renderAdminHomeStats();
        }
    },

    renderAdminUsers: function () {
        const container =
            document.getElementById("adminUsers");
        if (!container) return;

        const searchInput =
            document.getElementById("adminUserSearch");
        const divisionFilter =
            document.getElementById("adminUserDivisionFilter");
        const searchTerm = searchInput
            ? searchInput.value.trim().toLocaleLowerCase("id")
            : "";
        const selectedDivision = divisionFilter
            ? divisionFilter.value
            : "";
        const users = this.adminUsersData.filter((user) => {
            const matchesSearch = !searchTerm ||
                String(user.nim || "").toLocaleLowerCase("id").includes(searchTerm) ||
                String(user.nama || "").toLocaleLowerCase("id").includes(searchTerm);
            const matchesDivision = !selectedDivision ||
                String(user.divisi || "").trim() === selectedDivision;
            return matchesSearch && matchesDivision;
        });

        if (!this.adminUsersData.length) {
            container.innerHTML = '<p class="empty">Belum ada akun user.</p>';
            return;
        }
        if (!users.length) {
            container.innerHTML = '<p class="empty">Tidak ada peserta yang cocok dengan pencarian atau filter.</p>';
            return;
        }

        const rows = users.map((user) => {
            const isAdmin = user.role === "admin";
            return `
                <tr data-user-nim="${this.escape(user.nim)}"
                    data-user-role="${this.escape(user.role || "user")}"
                    data-user-nama="${this.escape(user.nama || "")}"
                    data-user-email="${this.escape(user.email || "")}"
                    data-user-divisi="${this.escape(user.divisi || "")}">
                    <td>${this.escape(user.nim)}</td>
                    <td>${this.escape(user.nama)}</td>
                    <td>${this.escape(user.divisi || "-")}</td>
                    <td><span class="admin-user-role${isAdmin ? " is-admin" : ""}">${isAdmin ? "Admin" : "User"}</span></td>
                    <td class="admin-user-device-label">${isAdmin
                        ? "Tidak dibatasi"
                        : this.escape(user.deviceLabel || "Belum terikat")
                    }</td>
                    <td>${isAdmin
                        ? '<span class="admin-user-readonly">Tidak dapat dikelola</span>'
                        : `<div class="admin-user-actions">
                            <button class="btn-secondary admin-user-edit" type="button"
                                data-edit-user="${this.escape(user.nim)}">Edit</button>
                            <button class="btn-secondary admin-user-reset-device" type="button"
                                data-reset-device="${this.escape(user.nim)}">Reset perangkat</button>
                        </div>`
                    }</td>
                </tr>
            `;
        }).join("");

        container.innerHTML = `
            <div class="admin-users-count">${users.length} peserta</div>
            <div class="table-wrapper admin-users-table">
                <table>
                    <thead>
                        <tr>
                            <th>NIM</th>
                            <th>Nama</th>
                            <th>Divisi</th>
                            <th>Role</th>
                            <th>Perangkat Login</th>
                            <th>Aksi</th>
                        </tr>
                    </thead>
                    <tbody>${rows}</tbody>
                </table>
            </div>
        `;
    },

    formatAdminRegistrationDate: function (value) {
        if (!value) {
            return "Belum tercatat";
        }
        const date = new Date(value);
        if (Number.isNaN(date.getTime())) {
            return value;
        }
        return new Intl.DateTimeFormat("id-ID", {
            dateStyle: "medium",
            timeStyle: "short",
            timeZone: "Asia/Jakarta"
        }).format(date);
    },

    getAdminApiErrorMessage: function (error, fallback) {
        const message = error && error.message
            ? error.message
            : fallback;
        if (message === "Aksi tidak dikenali.") {
            return "API server belum diperbarui. Pastikan deployment Vercel sudah selesai.";
        }
        return message || fallback;
    },


    // =========================================
    // QR ADMIN
    // =========================================

    generateAdminQrCodes: async function (mode = "MASUK") {

        const status =
            document.getElementById("adminQrStatus");
        const qrMessage =
            document.getElementById("adminHomeQrMessage");

        if (
            typeof QRCode ===
            "undefined"
        ) {

            console.warn(
                "QRCode library tidak tersedia."
            );

            if (status) {
                status.textContent = "Tidak aktif";
                status.className = "admin-qr-status is-inactive";
            }
            if (qrMessage) {
                qrMessage.textContent = "Library QR tidak tersedia.";
            }
            return;

        }

        this.activeQrMode =
            mode;

        const qrCardId =
            mode === "PULANG" ?
                "adminQrCardPulang" :
                "adminQrCardMasuk";

        const qrBoxId =
            mode === "PULANG" ?
                "adminQrPulang" :
                "adminQrMasuk";


        const qrCard =
            document.getElementById(
                qrCardId
            );

        const qrBox =
            document.getElementById(
                qrBoxId
            );


        if (!qrCard || !qrBox) {

            return;

        }


        qrCard.classList.remove(
            "hidden"
        );


        const otherCardId =
            mode === "PULANG" ?
                "adminQrCardMasuk" :
                "adminQrCardPulang";

        const otherCard =
            document.getElementById(
                otherCardId
            );

        if (otherCard) {

            otherCard.classList.add(
                "hidden"
            );

        }

        try {

            if (status) {
                status.textContent = "Memuat...";
                status.className = "admin-qr-status is-loading";
            }
            const qrData =
                await this.getTimeQrData();


            qrBox.innerHTML = "";

            new QRCode(
                qrBox,
                {
                    text: qrData.payload,
                    width: 220,
                    height: 220,
                    colorDark:
                        mode === "PULANG" ?
                            "#198754" :
                            "#0F4C81",
                    colorLight: "#ffffff",
                    correctLevel:
                        QRCode.CorrectLevel.H
                }
            );

            this.activeQrSlot =
                qrData.slot;


            const validity =
                qrCard.querySelector(".qr-validity");

            const countdown =
                qrCard.querySelector(".qr-countdown");


            if (validity) {

                validity.textContent =
                    this.formatWibDateTime(
                        qrData.expiresAt
                    );

            }


            if (countdown) {

                countdown.textContent =
                    this.formatQrCountdown(
                        qrData.expiresAt
                    );

            }

            if (status) {
                status.textContent = "Aktif";
                status.className = "admin-qr-status is-active";
            }
            if (qrMessage) {
                qrMessage.textContent =
                    `QR ${mode === "PULANG" ? "pulang" : "masuk"} aktif sampai ${this.formatWibDateTime(qrData.expiresAt)} WIB.`;
            }

        } catch (error) {

            qrBox.innerHTML = "";
            this.activeQrSlot = null;
            if (status) {
                status.textContent = "Tidak aktif";
                status.className = "admin-qr-status is-inactive";
            }
            if (qrMessage) {
                qrMessage.textContent =
                    error.message || "QR tidak dapat ditampilkan.";
            }


            const validity =
                qrCard.querySelector(".qr-validity");

            if (validity) {

                validity.textContent =
                    error.message ||
                    "QR tidak dapat dibuat.";

            }


            console.error(
                "GENERATE QR ERROR:",
                error.message
            );

        }

    },

    setUserAttendanceActionsVisible: function (visible) {
        const actions = document.getElementById("userAttendanceActions");
        if (actions) {
            actions.classList.toggle("hidden", !visible);
        }
    },

    updateUserTodayAttendance: function (records) {
        const checkIn = document.getElementById("userTodayCheckIn");
        const checkOut = document.getElementById("userTodayCheckOut");
        const statusBadge = document.getElementById("userTodayStatusBadge");
        if (!checkIn || !checkOut || !statusBadge) return;

        const today =
            new Date(Date.now() + QR_WIB_OFFSET)
                .toISOString()
                .slice(0, 10);
        const attendance = Array.isArray(records)
            ? records.find((item) => String(item.tanggal || "").slice(0, 10) === today)
            : null;

        checkIn.textContent = attendance && attendance.jamMasuk
            ? attendance.jamMasuk
            : "-";
        checkOut.textContent = attendance && attendance.jamPulang
            ? attendance.jamPulang
            : "-";
        statusBadge.textContent = !Array.isArray(records)
            ? "Tidak tersedia"
            : attendance
                ? (attendance.status || "Sudah absen")
                : "Belum absen";
    },

    updateUserMonthlySummary: function () {
        const elements = {
            present: document.getElementById("userMonthlyPresent"),
            leave: document.getElementById("userMonthlyLeave"),
            sick: document.getElementById("userMonthlySick"),
            absent: document.getElementById("userMonthlyAbsent"),
            progress: document.getElementById("userMonthlyProgressBar"),
            progressTrack: document.querySelector(".user-month-progress"),
            note: document.getElementById("userMonthlySummaryNote")
        };
        if (Object.values(elements).some((element) => !element)) return;

        if (this.userMonthlyAttendanceError || this.userMonthlyLeaveRequestsError) {
            const error =
                this.userMonthlyAttendanceError ||
                this.userMonthlyLeaveRequestsError;
            elements.present.textContent = "-";
            elements.leave.textContent = "-";
            elements.sick.textContent = "-";
            elements.absent.textContent = "-";
            elements.progress.style.width = "0%";
            elements.progressTrack.setAttribute("aria-valuenow", "0");
            elements.note.textContent =
                error || "Ringkasan bulan ini gagal dimuat.";
            elements.note.classList.add("error");
            return;
        }

        if (
            !Array.isArray(this.userMonthlyAttendanceData) ||
            !Array.isArray(this.userMonthlyLeaveRequestsData)
        ) {
            elements.note.textContent = "Memuat ringkasan bulan ini...";
            return;
        }

        elements.note.classList.remove("error");
        const today =
            new Date(Date.now() + QR_WIB_OFFSET)
                .toISOString()
                .slice(0, 10);
        const month = today.slice(0, 7);
        const statusByDate = new Map();

        this.userMonthlyAttendanceData.forEach((item) => {
            const date = String(item.tanggal || "").slice(0, 10);
            if (
                !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
                date.slice(0, 7) !== month ||
                date > today
            ) {
                return;
            }

            const weekday = new Date(date + "T00:00:00Z").getUTCDay();
            if (weekday === 0 || weekday === 6) return;

            const status = String(item.status || "").trim().toLowerCase();
            if (item.jamMasuk || status === "hadir") {
                statusByDate.set(date, "Hadir");
            } else if (status === "izin") {
                statusByDate.set(date, "Izin");
            } else if (status === "sakit") {
                statusByDate.set(date, "Sakit");
            } else if (status === "alpha" || status === "alpa") {
                statusByDate.set(date, "Alpha");
            }
        });

        this.userMonthlyLeaveRequestsData.forEach((request) => {
            const date = String(request.date || "").slice(0, 10);
            if (
                request.status !== "approved" ||
                !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
                date.slice(0, 7) !== month ||
                date > today
            ) {
                return;
            }

            const weekday = new Date(date + "T00:00:00Z").getUTCDay();
            if (weekday === 0 || weekday === 6) return;

            const existingStatus = statusByDate.get(date);
            if (!existingStatus || existingStatus === "Alpha") {
                statusByDate.set(
                    date,
                    request.type === "sakit" ? "Sakit" : "Izin"
                );
            }
        });

        const counts = {
            Hadir: 0,
            Izin: 0,
            Sakit: 0,
            Alpha: 0
        };
        let workdays = 0;
        const lastDay = Number(today.slice(8, 10));
        const registrationDate =
            this.userMonthlyRegistrationDate;
        const firstDay =
            registrationDate.slice(0, 7) === today.slice(0, 7)
                ? Math.max(1, Number(registrationDate.slice(8, 10)) || 1)
                : 1;

        for (let day = firstDay; day <= lastDay; day += 1) {
            const date = [
                today.slice(0, 7),
                String(day).padStart(2, "0")
            ].join("-");
            const weekday = new Date(date + "T00:00:00Z").getUTCDay();
            if (weekday === 0 || weekday === 6) continue;

            workdays += 1;
            const status = statusByDate.get(date) || "Alpha";
            counts[status] += 1;
        }

        const attendanceRate = workdays
            ? Math.round((counts.Hadir / workdays) * 100)
            : 0;
        elements.present.textContent = counts.Hadir;
        elements.leave.textContent = counts.Izin;
        elements.sick.textContent = counts.Sakit;
        elements.absent.textContent = counts.Alpha;
        elements.progress.style.width = attendanceRate + "%";
        elements.progressTrack.setAttribute(
            "aria-valuenow",
            String(attendanceRate)
        );
        elements.note.textContent =
            `Tingkat kehadiran ${attendanceRate}% dari ${workdays} hari kerja yang sudah lewat. ` +
            "Hari kerja dihitung Senin–Jumat; hari libur nasional belum dikecualikan.";
    },


    // =========================================
    // RIWAYAT ADMIN
    // =========================================

    loadAdminHistory: async function (
        admin
    ) {

        const container =
            document.getElementById(
                "adminHistory"
            );


        if (!container) {

            return;

        }


        container.innerHTML =
            "Memuat data absensi...";


        try {

            const result =
                await apiRequest(
                    "riwayat_semua",
                    {
                        nim: admin.nim
                    }
                );


            if (!result.status) {
                throw new Error(
                    result.message || "Gagal mengambil data."
                );
            }


            const data = result.riwayat || [];
            this.adminHistoryData = data;
            const currentSlot = String(this.getSlot());
            this.lastAdminHistorySlot = Number(currentSlot);
            const currentPeriodData = data.filter((item) =>
                String(item.qrMasukSlot || "").trim() === currentSlot ||
                String(item.qrPulangSlot || "").trim() === currentSlot
            );

            const total =
                document.getElementById(
                    "adminPeriodAttendanceTotal"
                );


            if (total) {

                total.textContent =
                    currentPeriodData.length;

            }


            this.renderAdminHistoryPeriod();
        } catch (error) {
            console.error("ADMIN HISTORY ERROR:", error);
            container.innerHTML = `
                <p class="error">${this.escape(
                    this.getAdminApiErrorMessage(error, "Gagal mengambil data absensi.")
                )}</p>
            `;
        }
    },

    getAdminQrPeriodLabel: function (slot) {
        const start = Number(slot) * QR_SLOT_MS - QR_WIB_OFFSET;
        const end = (Number(slot) + 1) * QR_SLOT_MS - QR_WIB_OFFSET;
        return `${this.formatWibDateTime(start)} - ${this.formatWibDateTime(end)}`;
    },

    renderAdminHistoryPeriod: function () {
        const container = document.getElementById("adminHistory");
        const label = document.getElementById("adminQrPeriodLabel");
        const print = document.getElementById("btnAdminPrintHistory");
        const download = document.getElementById("btnAdminDownloadHistory");
        if (!container) return;

        const slot = String(this.getSlot());
        const reportData = this.adminHistoryData.filter((item) => {
            const checkInSlot = String(item.qrMasukSlot || "").trim();
            const checkOutSlot = String(item.qrPulangSlot || "").trim();
            return checkInSlot === slot || checkOutSlot === slot;
        });
        const periodLabel = this.getAdminQrPeriodLabel(slot);

        if (label) label.textContent = `Periode QR aktif: ${periodLabel}`;
        if (print) print.disabled = reportData.length === 0;
        if (download) download.disabled = reportData.length === 0;

        if (!reportData.length) {
            container.innerHTML = '<div class="empty">Tidak ada absensi pada periode QR ini.</div>';
            return;
        }

        let html = `
            <h4 class="print-report-title">Laporan Absensi - ${this.escape(periodLabel)}</h4>
            <div class="table-wrapper">
                <table>
                    <thead>
                        <tr>
                            <th>NIM</th>
                            <th>Nama</th>
                            <th>Tanggal</th>
                            <th>Masuk</th>
                            <th>Pulang</th>
                            <th>QR Masuk</th>
                            <th>QR Pulang</th>
                            <th>Status</th>
                        </tr>
                    </thead>
                    <tbody>
        `;

        reportData.forEach((item) => {
            html += `
                <tr>
                    <td>${this.escape(item.nim)}</td>
                    <td>${this.escape(item.nama)}</td>
                    <td>${this.escape(item.tanggal)}</td>
                    <td>${this.escape(item.jamMasuk || "-")}</td>
                    <td>${this.escape(item.jamPulang || "-")}</td>
                    <td>${this.escape(item.qrMasukSlot ? this.getAdminQrPeriodLabel(String(item.qrMasukSlot)) : "-")}</td>
                    <td>${this.escape(item.qrPulangSlot ? this.getAdminQrPeriodLabel(String(item.qrPulangSlot)) : "-")}</td>
                    <td>${this.escape(item.status || "-")}</td>
                </tr>
            `;
        });

        container.innerHTML = `${html}</tbody></table></div>`;
    },

    downloadAdminHistoryPeriod: function () {
        const slot = String(this.getSlot());
        const reportData = this.adminHistoryData.filter((item) => {
            const checkInSlot = String(item.qrMasukSlot || "").trim();
            const checkOutSlot = String(item.qrPulangSlot || "").trim();
            return checkInSlot === slot || checkOutSlot === slot;
        });
        if (!reportData.length) return;

        const columns = [
            ["NIM", "nim"],
            ["Nama", "nama"],
            ["Tanggal", "tanggal"],
            ["Jam Masuk", "jamMasuk"],
            ["Jam Pulang", "jamPulang"],
            ["QR Masuk", "qrMasukSlot"],
            ["QR Pulang", "qrPulangSlot"],
            ["Status", "status"]
        ];
        const csvValue = (value) =>
            `"${String(value == null ? "" : value).replace(/"/g, '""')}"`;
        const rows = [
            ["Periode QR", this.getAdminQrPeriodLabel(slot)],
            [],
            columns.map((column) => column[0]),
            ...reportData.map((item) => columns.map(([, key]) => {
                if (key === "qrMasukSlot" || key === "qrPulangSlot") {
                    return item[key]
                        ? this.getAdminQrPeriodLabel(String(item[key]))
                        : "-";
                }
                return item[key] || "-";
            }))
        ];
        const csv = "\uFEFF" + rows
            .map((row) => row.map(csvValue).join(","))
            .join("\r\n");
        const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `laporan-absensi-qr-${slot}.csv`;
        document.body.appendChild(link);
        link.click();
        link.remove();
        URL.revokeObjectURL(url);
    },


    // =========================================
    // QR SCANNER
    // =========================================

    startScanner: async function (user) {

    const scanResult =
        document.getElementById(
            "scanResult"
        );


    // Reset QR sebelumnya

    this.scannedQR = "";
    this.setUserAttendanceActionsVisible(false);


    if (scanResult) {

        scanResult.textContent =
            "Menyalakan kamera...";

    }


    try {

        await Scanner.start(

            "qrReader",

            async (decodedText) => {

                // =====================================
                // CEK QR
                // =====================================

                const qr =
                    String(
                        decodedText || ""
                    ).trim();

                let isValidQr = false;

                try {

                    isValidQr =
                        await this.isCurrentTimeQr(qr);

                } catch (error) {

                    this.scannedQR = "";
                    this.setUserAttendanceActionsVisible(false);

                    if (scanResult) {

                        scanResult.textContent =
                            error.message ||
                            "QR Code tidak dapat diverifikasi.";

                        scanResult.classList.add("error");

                    }


                    Scanner.reset();
                    return;

                }


                if (!isValidQr) {

                    this.scannedQR = "";
                    this.setUserAttendanceActionsVisible(false);


                    if (scanResult) {

                        scanResult.textContent =
                            "QR Code sudah kedaluwarsa, minta QR terbaru ke admin";

                        scanResult.classList.remove("success");
                        scanResult.classList.add("error");

                    }


                    Scanner.reset();


                    return;

                }


                // =====================================
                // QR VALID
                // =====================================

                this.scannedQR =
                    qr;
                this.setUserAttendanceActionsVisible(true);


                if (scanResult) {

                    scanResult.textContent =
                        "✅ QR Code valid. Silakan pilih Absen Masuk atau Absen Pulang.";

                    scanResult.classList.remove("error");

                }


                // Jangan scan berulang

                Scanner.reset();

            }

        );


    } catch (error) {

        console.error(
            "START SCANNER ERROR:",
            error
        );


        if (scanResult) {

            scanResult.textContent =
                "❌ Kamera tidak dapat digunakan. Pastikan izin kamera diberikan.";

        }

    }

},


    // =========================================
    // SECURITY / ESCAPE HTML
    // =========================================

    escape: function (value) {

        return String(
            value ?? ""
        )

            .replace(
                /&/g,
                "&amp;"
            )

            .replace(
                /</g,
                "&lt;"
            )

            .replace(
                />/g,
                "&gt;"
            )

            .replace(
                /"/g,
                "&quot;"
            )

            .replace(
                /'/g,
                "&#039;"
            );

    }

};