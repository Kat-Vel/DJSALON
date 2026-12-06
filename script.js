// --- ACCOUNTS REGISTRY ---
      // Filled in once the page has asked the server who is signed in.
      const currentPageUrl = new URL(window.location.href);
      let removedQueryParams = false;
      const ownerLoginRedirect =
        currentPageUrl.searchParams.get("login") === "1";
      if (currentPageUrl.searchParams.has("login")) {
        currentPageUrl.searchParams.delete("login");
        removedQueryParams = true;
      }
      ["cancellationReason", "refundProof"].forEach((key) => {
        if (currentPageUrl.searchParams.has(key)) {
          currentPageUrl.searchParams.delete(key);
          removedQueryParams = true;
        }
      });
      if (removedQueryParams) {
        window.history.replaceState(
          window.history.state,
          "",
          `${currentPageUrl.pathname}${currentPageUrl.search}${currentPageUrl.hash}`,
        );
      }

      const registeredUsers = window.DJSALON_AUTH.getUsers();
      let currentUser = null;

      let servicesData = []; // loaded from /api/services

      let reviewsData = []; // loaded from /api/reviews
      let salonPaymentSettings = {
        gcashMobileNumber: "",
        gcashAccountName: "",
        instructions: "",
      };
      let salonPaymentSettingsLoaded = false;
      let serviceStationActive = null;
      let stationStatusLoaded = false;
      let stationStatusUpdateBusy = false;

      function renderSalonPaymentSettings() {
        $("#salonGcashMobileNumber").text(
          salonPaymentSettings.gcashMobileNumber || "Not configured",
        );
        $("#salonGcashAccountName").text(
          salonPaymentSettings.gcashAccountName || "Not configured",
        );
        $("#salonPaymentInstructions").text(
          salonPaymentSettings.instructions ||
            "Salon payment instructions are not configured.",
        );
      }

      function paymentSettingsError() {
        if (!salonPaymentSettingsLoaded) {
          return "Salon payment settings are still loading.";
        }
        if (!salonPaymentSettings.instructions.trim()) {
          return "Salon payment instructions are not configured.";
        }
        if (
          $("#bookingPaymentMethod").val() === "GCash" &&
          (!salonPaymentSettings.gcashMobileNumber.trim() ||
            !salonPaymentSettings.gcashAccountName.trim())
        ) {
          return "GCash account details are not configured. Contact the salon.";
        }
        return "";
      }

      function peso(n) {
        return (
          "₱" +
          Number(n).toLocaleString("en-PH", {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })
        );
      }

      const api = (path, options) => window.DJSALON_AUTH.api(path, options);
      let bookings = []; // service requests: Pending / Accepted / Rejected (from MySQL)
      let staffDeviceAlerts = [];
      let staffDeviceAlertsError = "";
      const staffDeviceAlertLabels = {
        call_staff: "Call staff",
        billing: "Billing requested",
        addons: "Add-on requested",
      };

      document
        .getElementById("bookingCancellationForm")
        .addEventListener("submit", (event) => {
          event.preventDefault();
          const errorElement = document.getElementById(
            "bookingCancellationError",
          );
          if (typeof window.submitBookingCancellation !== "function") {
            errorElement.textContent =
              "The cancellation form is still loading. Please try again.";
            return;
          }
          window.submitBookingCancellation(event).catch((error) => {
            errorElement.textContent =
              error && error.message
                ? error.message
                : "The booking could not be cancelled. Please try again.";
          });
        });

      function bookingAppointmentText(booking) {
        if (booking.appointmentDate && booking.appointmentTime) {
          return `Appointment: ${esc(booking.appointmentDate)} · ${esc(booking.appointmentTime)}`;
        }
        return `Requested: ${esc(booking.time)}`;
      }

      function replaceBooking(updated) {
        const index = bookings.findIndex(
          (x) => Number(x.id) === Number(updated.id),
        );
        if (index === -1) bookings.unshift(updated);
        else bookings[index] = updated;
      }
      const isGuest = () => currentUser && currentUser.role === "Guest";
      const myBookings = () =>
        bookings.filter((b) => b.customer === currentUser.name);
      const toastFlagCount = () =>
        myBookings().filter((b) => b.toasted).length +
        myBookings().filter((b) => b.payToasted).length;
      function syncToastFlags() {
        if (!isGuest()) return;
        const mine = myBookings();
        api("/api/bookings/flags", {
          method: "POST",
          body: {
            toasted: mine.filter((b) => b.toasted).map((b) => b.id),
            payToasted: mine.filter((b) => b.payToasted).map((b) => b.id),
          },
        }).catch(() => {});
      }

      async function loadSiteData() {
        const staffy =
          currentUser &&
          (currentUser.role === "Owner" || currentUser.role === "Staff");
        const jobs = [
          api("/api/services").then((d) => {
            servicesData = d.services;
          }),
          api("/api/reviews").then((d) => {
            reviewsData = d.reviews;
          }),
          api("/api/settings/promo").then((d) => {
            if (d.title) $("#promoTitle").text(d.title);
            if (d.desc) $("#promoDesc").text(d.desc);
          }),
          api("/api/settings/payment").then((d) => {
            salonPaymentSettings = {
              gcashMobileNumber: d.gcashMobileNumber || "",
              gcashAccountName: d.gcashAccountName || "",
              instructions: d.instructions || "",
            };
            salonPaymentSettingsLoaded = true;
            renderSalonPaymentSettings();
          }),
          api("/api/settings/station").then((d) => {
            serviceStationActive = Boolean(d.active);
            stationStatusLoaded = true;
          }),
        ];
        if (currentUser) {
          revenueDataStatus = "loading";
          revenueDataError = "";
          jobs.push(
            api("/api/bookings").then((d) => {
              bookings = d.bookings;
              revenueDataStatus = "ready";
              revenueDataError = "";
            }).catch((error) => {
              revenueDataStatus = "error";
              revenueDataError =
                error && error.message
                  ? error.message
                  : "Revenue data could not be loaded.";
              throw error;
            }),
          );
        }
        if (staffy)
          jobs.push(
            api("/api/schedules").then((d) => {
              schedules = d.schedules;
            }),
            api("/api/staff/device-alerts")
              .then((d) => {
                staffDeviceAlerts = d.alerts;
                staffDeviceAlertsError = "";
              })
              .catch((error) => {
                staffDeviceAlertsError =
                  error && error.message
                    ? error.message
                    : "Station alerts could not be loaded.";
              }),
          );
        await Promise.all(jobs);
      }

      // --- WORKSPACE STATE (staff / owner) ---
      const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
      let schedules = []; // loaded from /api/schedules (staff / owner only)

      const WS_TABS = {
        Staff: [
          ["notifs", "Console", "fa-gauge"],
          ["payments", "Payments", "fa-credit-card"],
          ["services", "Manage Services", "fa-list-check"],
          ["schedules", "Staff Schedules", "fa-calendar-days"],
          ["feedback", "Guest Feedback", "fa-star"],
        ],
        Owner: [
          ["notifs", "Bookings", "fa-calendar-check"],
          ["payments", "Payments", "fa-credit-card"],
          ["services", "Services", "fa-scissors"],
          ["staff", "Staff", "fa-users"],
          ["reports", "Reports", "fa-chart-pie"],
          ["settings", "Settings", "fa-gear"],
        ],
      };
      const ownerWorkspaceTabStorageKey = (username) =>
        `djsalon.ownerWorkspaceTab:${username}`;
      function savedOwnerWorkspaceTab(username) {
        try {
          const savedTab = localStorage.getItem(
            ownerWorkspaceTabStorageKey(username),
          );
          return WS_TABS.Owner.some(([key]) => key === savedTab)
            ? savedTab
            : null;
        } catch (error) {
          console.warn("Could not restore the last Owner Hub section.", error);
          return null;
        }
      }
      function saveOwnerWorkspaceTab(username, tab) {
        try {
          localStorage.setItem(ownerWorkspaceTabStorageKey(username), tab);
        } catch (error) {
          console.warn("Could not remember the selected Owner Hub section.", error);
        }
      }
      let custPane = "overview",
        custFilter = "All";
      const defaultBookingStation = "Station 01";
      let wsTab = null;
      let settingsTab = "salon";
      let activityLogPage = 1;
      let activityLogTotal = 0;
      let activityLogItems = [];
      let activityLogSearch = "";
      let activityLogRole = "all";
      let activityLogAction = "all";
      let activityLogTimeZone = "";
      let activityLogStatus = "idle";
      let activityLogError = "";
      let activityLogRequestId = 0;
      let activityLogSearchTimer = null;
      const ACTIVITY_LOG_PAGE_SIZE = 10;
      const esc = (s) =>
        String(s == null ? "" : s).replace(
          /[&<>"']/g,
          (c) =>
            ({
              "&": "&amp;",
              "<": "&lt;",
              ">": "&gt;",
              '"': "&quot;",
              "'": "&#39;",
            })[c],
        );
      const isoDate = (date) =>
        `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
      const today = () => isoDate(new Date());
      const parseIsoDate = (value) => {
        const [year, month, day] = String(value).split("-").map(Number);
        return new Date(year, month - 1, day);
      };
      const monthStart = (date) =>
        new Date(date.getFullYear(), date.getMonth(), 1);
      const monthKey = (date) =>
        `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
      let revenueMonthDate = monthStart(new Date());
      let revenueSelectedDate = today();
      let revenueFilter = "paid";
      let revenueRangeStart = isoDate(monthStart(new Date()));
      let revenueRangeEnd = today();
      let revenueAnalyticsChart = null;
      let revenueDataStatus = "loading";
      let revenueDataError = "";
      let revenueRequestVersion = 0;
      const shortName = (n) => String(n).replace(/\s*\(.*\)\s*$/, "");

      $(document).ready(async function () {
        const fail = (error) =>
          showToast(
            "Not saved",
            esc(error && error.message ? error.message : "Something went wrong."),
            false,
          );
        await window.DJSALON_AUTH.ready;
        currentUser = window.DJSALON_AUTH.getCurrentUser();
        if (currentUser?.role === "Owner" && !ownerLoginRedirect) {
          try {
            await window.DJSALON_AUTH.logout();
          } catch (error) {
            console.error("Could not clear the previous Owner session.", error);
            alert(
              "The salon homepage will open, but the previous Owner session could not be cleared. Please try signing out again.",
            );
          }
          currentUser = window.DJSALON_AUTH.getCurrentUser();
        }
        try {
          await loadSiteData();
        } catch (error) {
          alert(
            "Could not load salon data" +
              (error && error.message ? ": " + error.message : "."),
          );
        }
        renderServices();
        renderReviews();

        window.logout = function () {
          new bootstrap.Modal(document.getElementById("logoutModal")).show();
        };

        window.confirmLogout = function () {
          const m = bootstrap.Modal.getInstance(
            document.getElementById("logoutModal"),
          );
          if (m) m.hide();
          window.DJSALON_AUTH.logout()
            .catch((error) =>
              alert(
                error && error.message
                  ? `You were signed out, but the activity could not be recorded: ${error.message}`
                  : "You were signed out, but the activity could not be recorded.",
              ),
            )
            .finally(() => {
              currentUser = null;
              bookings = [];
              schedules = [];
              updateAuthUI();
            });
        };

        function renderFeedbackAccess() {
          const canReview = currentUser && currentUser.role === "Guest";
          $("#feedbackForm").removeClass("d-none");
          $("#feedbackName")
            .val(canReview ? currentUser.name : "")
            .prop("readonly", Boolean(canReview));
        }

        function updateAuthUI() {
          const role = currentUser ? currentUser.role : null;
          const staffy = role === "Owner" || role === "Staff";
          renderFeedbackAccess();
          $("body").toggleClass("role-staffy", staffy);
          $("#navMyBookingsBtn").toggleClass("d-none", role !== "Guest");
          $("#roleNav, #workspace").toggleClass("d-none", !staffy);
          $("body").toggleClass("in-app", !!currentUser);
          $("#appShell").toggleClass("d-none", !currentUser);
          $(".customer-only, .cp").removeClass("pane-on");
          updateNotifBadge();

          if (staffy) {
            if (!WS_TABS[role].some((t) => t[0] === wsTab)) {
              wsTab =
                role === "Owner"
                  ? savedOwnerWorkspaceTab(currentUser.username) || "reports"
                  : "notifs";
            }
            buildRoleNav();
            renderWs();
          } else {
            wsTab = null;
          }

          if (currentUser) {
            const roleLabel = role === "Guest" ? "Customer" : role;
            $("#authNavContainer").html(`
                        <div class="dropdown">
                            <button class="btn user-pill dropdown-toggle" type="button" data-bs-toggle="dropdown" aria-expanded="false">
                                <i class="fa-solid fa-user me-1 text-pink"></i> ${esc(shortName(currentUser.name))}
                            </button>
                            <ul class="dropdown-menu dropdown-menu-dark dropdown-menu-end">
                                <li><span class="dropdown-item-text small text-white-50">Signed in as <strong class="text-pink">${roleLabel}</strong></span></li>
                                <li><hr class="dropdown-divider"></li>
                                <li><button class="dropdown-item text-danger" type="button" onclick="logout()"><i class="fa-solid fa-right-from-bracket me-2"></i>Logout</button></li>
                            </ul>
                        </div>
                    `);
          } else {
            $("#authNavContainer").html(`
                        <a class="btn btn-sm btn-outline-light rounded-pill px-3" href="login.php"><i class="fa-solid fa-user-lock me-1 text-pink"></i> Login</a>
                    `);
          }
          if (currentUser) {
            $("#tbRole").text(
              "Signed in as " + (role === "Guest" ? "Customer" : role),
            );
            $("#tbTitle").text(role === "Owner" ? "Owner Hub" : "My DJ Salon");
            $("#sideTitle").text(
              role === "Owner" ? "Owner Hub" : "My DJ Salon",
            );
            if (role === "Guest") showPane("overview");
            else buildSide();
          }
          window.scrollTo(0, 0);
        }

        window.openStaffHub = function () {
          if (!currentUser || currentUser.role !== "Staff") return;
          new bootstrap.Offcanvas(
            document.getElementById("staffDashboard"),
          ).show();
        };

        // --- RENDER FUNCTIONS ---
        function renderServices() {
          const grid = $("#servicesGrid");
          grid.empty();
          servicesData
            .filter((s) => s.active !== false)
            .forEach((s) => {
              const fallbackImg =
                s.img ||
                "https://images.unsplash.com/photo-1560066984-138dadb4c035?auto=format&fit=crop&w=600&q=80";
              const safeTitle = s.title.replace(/'/g, "\\'");
              grid.append(`
                        <div class="col-md-4">
                            <div class="card service-card h-100">
                                <div class="service-img-wrapper">
                                    <img src="${esc(fallbackImg)}" alt="${esc(s.title)}" onerror="this.src='https://images.unsplash.com/photo-1560066984-138dadb4c035?auto=format&fit=crop&w=600&q=80'">
                                    <div class="price-tag">${peso(s.price)}</div>
                                </div>
                                <div class="card-body d-flex flex-column justify-content-between p-4">
                                    <div>
                                        <h4 class="fw-bold font-heading mb-2">${esc(s.title)}</h4>
                                        <p class="text-muted small">${esc(s.desc)}</p>
                                    </div>
                                    <div class="d-grid gap-2 mt-3">
                                        <button class="btn btn-pink" onclick="availService(${s.id})">
                                            <i class="fa-solid fa-calendar-check me-1"></i> Avail Service
                                        </button>
                                        <button class="btn btn-outline-pink" onclick="openAddonPicker(${s.id})">
                                            <i class="fa-solid fa-plus me-1"></i> Request Add-on
                                        </button>
                                    </div>
                                </div>
                            </div>
                        </div>
                    `);
            });
        }

        // =============== WORKSPACE (STAFF + OWNER) ===============
        function isOwner() {
          return currentUser && currentUser.role === "Owner";
        }
        const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
        const tbl = (heads, rows, empty, options = {}) =>
          rows.length
            ? `<div class="table-responsive"><table class="table table-sm table-hover align-middle mb-0 tbl-compact ${options.className || ""}"><thead class="table-light"><tr>${heads.map((h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${options.mobileLabels ? ` data-label="${esc(heads[i])}"` : ""}>${c}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
            : `<div class="text-muted small py-3 text-center">${empty}</div>`;

        // =============== APP SHELL + NEW PANES ===============
        const CUST_TABS = [
          ["overview", "Overview", "fa-house"],
          ["bookings", "My Bookings", "fa-calendar-check"],
          ["services", "Signature Services", "fa-scissors"],
          ["offers", "Offers", "fa-tag"],
          ["feedback", "Guest Feedback", "fa-star"],
        ];
        const PANE_EL = {
          overview: "#custOverview",
          bookings: "#custBookings",
          services: "#services",
          offers: "#promotions",
          feedback: "#feedback",
        };

        function buildSide() {
          if (!currentUser) return;
          const role = currentUser.role,
            guest = role === "Guest";
          const tabs = guest ? CUST_TABS : WS_TABS[role],
            cur = guest ? custPane : wsTab;
          $("#sideNav").html(
            tabs
              .map(
                ([k, l, ic]) =>
                  `<button type="button" class="side-link ${cur === k ? "active" : ""}" onclick="${guest ? `showPane('${k}')` : `openWs('${k}')`}"><i class="fa-solid ${ic}" style="width:18px"></i>${l}${k === "notifs" ? '<span class="task-badge badge rounded-pill bg-danger ms-auto d-none"></span>' : ""}</button>`,
              )
              .join(""),
          );
          const nm = shortName(currentUser.name),
            sub = guest
              ? "Customer / Guest"
              : role === "Owner"
                ? "Salon administrator"
                : "Salon’s Staff";
          const profileMarkup = `<div class="side-user-profile d-flex align-items-center gap-2 mb-2"><span class="avatar">${esc(nm.charAt(0).toUpperCase())}</span><div class="lh-sm"><div class="fw-semibold small">${esc(nm)}</div><small class="text-white-50">${sub}</small></div></div>`;
          $("#sideUser").html(
            `${profileMarkup}<button class="side-link mb-0" type="button" onclick="logout()"><i class="fa-solid fa-right-from-bracket" style="width:18px" aria-hidden="true"></i>Sign out</button>`,
          );
          $("#sideBar").removeClass("open");
          $("#tbTitle").text((tabs.find((t) => t[0] === cur) || [])[1] || "");
          $("#tbName").text(nm);
          $("#tbAvatar").text(nm.charAt(0).toUpperCase());
          if (!guest) updateTaskBadge();
        }

        window.closeCustomerNotifications = function () {
          const popover = document.getElementById(
            "customerNotificationPopover",
          );
          const toggle = document.getElementById(
            "customerNotificationToggle",
          );
          if (!popover || !toggle) return;
          popover.hidden = true;
          toggle.setAttribute("aria-expanded", "false");
        };
        function toggleCustomerNotifications() {
          const popover = document.getElementById(
            "customerNotificationPopover",
          );
          const toggle = document.getElementById(
            "customerNotificationToggle",
          );
          if (!popover || !toggle) return;
          if (!popover.hidden) {
            window.closeCustomerNotifications();
            return;
          }
          renderCust();
          popover.hidden = false;
          toggle.setAttribute("aria-expanded", "true");
          updateNotifBadge();
        }
        document.addEventListener("click", (event) => {
          const popover = document.getElementById(
            "customerNotificationPopover",
          );
          const toggle = document.getElementById(
            "customerNotificationToggle",
          );
          if (
            popover &&
            !popover.hidden &&
            !popover.contains(event.target) &&
            !toggle?.contains(event.target)
          ) {
            window.closeCustomerNotifications();
          }
        });
        document.addEventListener("keydown", (event) => {
          if (
            event.key === "Escape" &&
            !document.getElementById("customerNotificationPopover")?.hidden
          ) {
            window.closeCustomerNotifications();
            document
              .getElementById("customerNotificationToggle")
              ?.focus();
          }
        });

        window.showPane = function (k) {
          window.closeCustomerNotifications();
          custPane = k;
          $(".customer-only, .cp").removeClass("pane-on");
          $(PANE_EL[k]).addClass("pane-on");
          buildSide();
          renderCust();
          updateNotifBadge();
          window.scrollTo(0, 0);
        };
        window.showCustomerPayments = function () {
          window.showPane("bookings");
          document
            .getElementById("customerPaymentsCard")
            ?.scrollIntoView({ block: "start" });
        };
        window.bellGo = function () {
          if (!currentUser) return;
          if (currentUser.role === "Guest") toggleCustomerNotifications();
          else if (isStaffUser()) {
            openWs("notifs");
            document
              .getElementById("workspace")
              ?.scrollIntoView({ block: "start" });
          }
        };
        window.setCbFilter = function (f) {
          custFilter = f;
          renderCust();
        };

        function renderCustBase() {
          if (!currentUser || currentUser.role !== "Guest") return;
          const mine = bookings.filter((b) => b.customer === currentUser.name);
          const isCancelled = (booking) =>
            booking.status === "Cancelled" || booking.status === "Rejected";
          const cnt = (s) =>
            mine.filter((b) =>
              s === "Rejected" ? isCancelled(b) : b.status === s,
            ).length,
            paid = mine.filter(
              (b) =>
                Number(b.collected || 0) > 0 &&
                !b.hasRefundProof,
            );
          const n = unseenUpdates().length,
            one = (c, a, b) => `${c} ${c === 1 ? a : b}`;
          $("#custWelcome").text(
            "Welcome, " + shortName(currentUser.name) + ".",
          );
          $("#ovBookings").text(one(mine.length, "booking", "bookings"));
          $("#ovPays").text(
            paid.length
              ? peso(paid.reduce((t, b) => t + Number(b.collected || 0), 0))
              : "No payments yet",
          );
          $("#customerNotificationCount").text(n + " new");
          const pill = (k, c) =>
            `<button class="btn btn-sm ${custFilter === k ? "btn-pink" : "btn-outline-secondary"}" onclick="setCbFilter('${k}')">${k === "All" ? "All bookings" : k === "Rejected" ? "Cancelled" : k} &middot; ${c}</button>`;
          $("#cbPills").html(
            pill("All", mine.length) +
              pill("Pending", cnt("Pending")) +
              pill("Accepted", cnt("Accepted")) +
              pill("Rejected", cnt("Rejected")),
          );
          const list = mine.filter(
            (b) =>
              custFilter === "All" ||
              (custFilter === "Rejected"
                ? isCancelled(b)
                : b.status === custFilter),
          );
          $("#cbList").html(
            list.length
              ? list
                  .map(
                    (b) => {
                      const cancellationAction =
                        b.cancellationReason && b.hasRefundProof
                          ? `<button class="btn btn-sm btn-outline-danger mt-2" type="button" onclick="viewCancellationDetails(${Number(b.id)})"><i class="fa-solid fa-receipt me-1"></i>View cancellation details</button>`
                          : "";
                      const statusLabel =
                        b.status === "Cancelled" ||
                        (b.status === "Rejected" && b.cancellationReason)
                          ? "Cancelled"
                          : b.status;
                      const bookingTotalSummary =
                        Number(b.discountAmount) > 0
                          ? `<div class="small mt-1"><span class="text-muted">Original ${peso(b.originalTotal)}</span> · <span class="text-success">${esc(b.couponTitle || "Coupon")} ${Number(b.discountPercent)}% off (−${peso(b.discountAmount)})</span> · <strong>Final ${peso(b.total)}</strong></div>`
                          : `<div class="small fw-semibold mt-1">Total ${peso(b.total)}</div>`;
                      return `<div class="d-flex justify-content-between align-items-center border rounded-3 p-3"><div><strong>${esc(b.service)}</strong>${b.addons.length ? `<div class="small text-muted">Add-ons: ${esc(b.addons.join(", "))}</div>` : ""}<small class="text-muted d-block">${esc(b.station)} · ${bookingAppointmentText(b)}</small>${bookingTotalSummary}${cancellationAction}</div><span class="badge ${statusBadgeClass(b.status)} rounded-pill px-3 py-2">${esc(statusLabel)}</span></div>`;
                    },
                  )
                  .join("")
              : '<div class="text-center py-4"><i class="fa-regular fa-calendar text-pink fs-3 mb-2 d-block"></i><div class="fw-bold font-heading fs-5">Your first treatment is waiting.</div><p class="small text-muted mb-3">You have no bookings yet. Click “Avail Service” on a treatment to start.</p><button class="btn btn-pink btn-sm" onclick="showPane(\'services\')">Discover signature services</button></div>',
          );
          $("#cbPays").html(
            mine
              .filter((b) => b.bookingType === "online" || Number(b.collected || 0) > 0)
              .map((b) =>
                b.cancellationReason && b.hasRefundProof
                  ? `<div class="small py-2 border-bottom text-danger"><i class="fa-solid fa-rotate-left me-1"></i>${esc(b.service)} · booking cancelled, refund proof recorded. <button class="btn btn-sm btn-outline-danger ms-1" type="button" onclick="viewCancellationDetails(${Number(b.id)})">View proof</button></div>`
                  : b.paymentStatus === "for_verification"
                  ? `<div class="small py-2 border-bottom text-warning-emphasis"><i class="fa-regular fa-clock me-1"></i>${esc(b.service)} · receipt submitted, awaiting verification.</div>`
                  : Number(b.collected || 0) > 0
                    ? `<div class="small py-2 border-bottom"><i class="fa-solid fa-circle-check text-success me-1"></i><strong>Verified ${peso(b.collected)}</strong> · ${esc(b.service)} · Balance ${peso(b.balance)}</div>`
                    : `<div class="small py-2 border-bottom text-muted">${esc(b.service)} · Downpayment awaiting verification.</div>`,
              )
              .join("") ||
              '<div class="small text-muted">No payments or receipts yet.</div>',
          );
          const notifications = [];
          mine.forEach((b) => {
            const appointment = bookingAppointmentText(b);
            if (b.status !== "Pending" && !b.statusNotificationHidden) {
              const cancelled =
                b.status === "Cancelled" || b.status === "Rejected";
              const cancelledWithRefund =
                cancelled && b.cancellationReason && b.hasRefundProof;
              notifications.push({
                id: Number(b.id),
                type: "status",
                read: Boolean(b.seen),
                title: cancelled ? "Booking cancelled" : "Booking update",
                message: cancelledWithRefund
                  ? `Your ${esc(b.service)} booking was cancelled · ${appointment}.`
                  : `Your ${esc(b.service)} request was <strong>${esc(b.status.toLowerCase())}</strong> · ${appointment}.`,
                relatedAction: cancelledWithRefund
                  ? `<button class="btn btn-sm btn-outline-danger" type="button" onclick="viewCancellationDetails(${Number(b.id)})">View cancellation details</button>`
                  : "",
              });
            }
            if (
              Number(b.collected || 0) > 0 &&
              !b.hasRefundProof &&
              !b.paymentNotificationHidden
            ) {
              notifications.push({
                id: Number(b.id),
                type: "payment",
                read: Boolean(b.paySeen),
                title: "Payment verified",
                message: `<strong>${peso(b.collected)}</strong> confirmed for ${esc(b.service)} · Balance ${peso(b.balance)}.`,
                relatedAction:
                  '<button class="btn btn-sm btn-outline-secondary" type="button" onclick="showCustomerPayments()">View payment details</button>',
              });
            }
          });
          $("#customerNotificationList").html(
            notifications.length
              ? notifications
                  .map(
                    (notification) => `
                      <article class="customer-notification-item ${notification.read ? "is-read" : "is-unread"}">
                        <div class="customer-notification-item-heading">
                          <strong>${notification.title}</strong>
                          <span class="customer-notification-status">${notification.read ? "Read" : "Unread"}</span>
                        </div>
                        <p>${notification.message}</p>
                        <div class="customer-notification-actions">
                          ${notification.relatedAction}
                          ${notification.read ? "" : `<button class="btn btn-sm btn-outline-secondary" type="button" onclick="updateCustomerNotification(${notification.id}, '${notification.type}', 'read')">Mark as read</button>`}
                          <button class="btn btn-sm btn-outline-danger" type="button" onclick="updateCustomerNotification(${notification.id}, '${notification.type}', 'delete')">Delete</button>
                        </div>
                      </article>`,
                  )
                  .join("")
              : '<div class="customer-notification-empty">You’re all caught up. Booking decisions and payment confirmations will appear here.</div>',
          );
          if (custPane !== "bookings") {
            $("#customerNotificationList").append(
              `<button class="customer-update-more" type="button" onclick="showPane('bookings')">View bookings &amp; receipts <i class="fa-solid fa-arrow-right" aria-hidden="true"></i></button>`,
            );
          }
        }

        function renderCust() {
          renderCustBase();
          if (!currentUser || currentUser.role !== "Guest") return;
          $("#ovOfferTitle").text($("#promoTitle").text());
        }

        let accountCreationInProgress = false;
        window.openAddAccountModal = function () {
          if (!isOwner() || accountCreationInProgress) return;
          const form = document.getElementById("addAccountForm");
          form.reset();
          $("#addAccountError").text("");
          $("#submitAddAccount").prop("disabled", false);
          $("#submitAddAccount").html(
            '<i class="fa-solid fa-user-plus me-1"></i>Create account',
          );
          bootstrap.Modal.getOrCreateInstance(
            document.getElementById("addAccountModal"),
          ).show();
        };

        window.addAccount = async function (event) {
          if (event) event.preventDefault();
          if (!isOwner() || accountCreationInProgress) return;
          const form = document.getElementById("addAccountForm");
          if (!form || !form.reportValidity()) return;
          const submitButton = document.getElementById("submitAddAccount");
          if (submitButton.disabled) return;
          const account = {
            name: document.getElementById("addAccountName").value.trim(),
            username: document
              .getElementById("addAccountUsername")
              .value.trim(),
            password: document.getElementById("addAccountPassword").value,
            role:
              document.getElementById("addAccountRole").value === "Customer"
                ? "Guest"
                : "Staff",
          };
          accountCreationInProgress = true;
          submitButton.disabled = true;
          submitButton.innerHTML =
            '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Creating…';
          $("#addAccountError").text("");
          try {
            registeredUsers.push(await window.DJSALON_AUTH.saveUser(account));
            bootstrap.Modal.getOrCreateInstance(
              document.getElementById("addAccountModal"),
            ).hide();
            form.reset();
            renderWs();
          } catch (error) {
            $("#addAccountError").text(
              error && error.message
                ? error.message
                : "Could not create the account. Please try again.",
            );
          } finally {
            accountCreationInProgress = false;
            submitButton.disabled = false;
            submitButton.innerHTML =
              '<i class="fa-solid fa-user-plus me-1"></i>Create account';
          }
        };

        function consoleKpi() {
          const pend = bookings.filter((b) => b.status === "Pending").length;
          const avg = reviewsData.length
            ? (
                reviewsData.reduce((t, r) => t + r.rating, 0) /
                reviewsData.length
              ).toFixed(1) + " ★"
            : "—";
          const c = (l, v, ic) =>
            `<div class="col-6 col-lg-4"><div class="kpi h-100"><div class="d-flex justify-content-between"><small class="text-muted fw-semibold text-uppercase">${l}</small><i class="fa-solid ${ic} text-pink"></i></div><div class="fs-3 fw-bold mt-1">${v}</div></div></div>`;
          const stationStatus =
            serviceStationActive === null
              ? "Loading…"
              : serviceStationActive
                ? "Active"
                : "Inactive";
          return `<div class="row g-3 mb-3">${c("Pending bookings", pend, "fa-calendar-check")}${c("Avg. rating", avg, "fa-star")}${c("Service station", stationStatus, "fa-chair")}</div>`;
        }

        function stationAvailabilityPanel() {
          if (!isOwner()) return "";
          const active = serviceStationActive === true;
          const status = !stationStatusLoaded
            ? "Loading status…"
            : active
              ? "Active — accepting appointments"
              : "Inactive — appointments are paused";
          return `<div class="ws-card d-flex justify-content-between align-items-center gap-3 flex-wrap mb-3">
            <div>
              <h6 class="fw-bold mb-1"><i class="fa-solid fa-chair text-pink me-2"></i>Single service station</h6>
              <div class="small ${active ? "text-success" : "text-danger"}">${esc(status)}</div>
            </div>
            <button type="button" class="btn ${active ? "btn-outline-danger" : "btn-pink"} rounded-pill" onclick="toggleServiceStation()" ${stationStatusLoaded ? "" : "disabled"}>
              ${active ? "Deactivate station" : "Activate station"}
            </button>
          </div>`;
        }

        let paymentFilterTab = "all";
        let paymentSearch = "";
        let paymentDateFilter = "";
        let paymentStatusFilter = "all";
        let paymentSort = "outstanding";
        let paymentPage = 1;
        const paymentsPerPage = 10;

        function paymentStatusOf(booking) {
          if (booking.paid || Number(booking.balance || 0) <= 0) return "paid";
          return Number(booking.collected || 0) > 0 ? "partial" : "unpaid";
        }

        function paymentDateOf(booking) {
          return String(booking.paidDate || booking.date || "").slice(0, 10);
        }

        function paymentDateLabel(value) {
          const date = String(value || "").slice(0, 10);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Date unavailable";
          const parsed = new Date(`${date}T12:00:00`);
          return Number.isNaN(parsed.getTime())
            ? "Date unavailable"
            : parsed.toLocaleDateString("en-US", {
                month: "long",
                day: "numeric",
                year: "numeric",
              });
        }

        function panePayments() {
          const accepted = bookings.filter(
            (booking) =>
              !booking.sample &&
              booking.status === "Accepted" &&
              Number(booking.total) > 0,
          );
          const dueCount = accepted.filter(
            (booking) => Number(booking.balance || 0) > 0,
          ).length;
          const paidCount = accepted.filter(
            (booking) => paymentStatusOf(booking) === "paid",
          ).length;
          const realBookings = bookings.filter((booking) => !booking.sample);
          const totalCollected = realBookings.reduce(
            (sum, booking) => sum + Number(booking.collected || 0),
            0,
          );
          const todayCollection = realBookings.reduce(
            (sum, booking) =>
              sum +
              (booking.payments || []).reduce(
                (paymentSum, payment) =>
                  paymentSum +
                  (String(payment.paidDate || "").slice(0, 10) === today()
                    ? Number(payment.amount) || 0
                    : 0),
                0,
              ),
            0,
          );
          const serviceCounts = new Map();
          accepted.forEach((booking) => {
            [...new Set([booking.service, ...(booking.addons || [])])]
              .filter(Boolean)
              .forEach((service) => {
                serviceCounts.set(
                  service,
                  (serviceCounts.get(service) || 0) + 1,
                );
              });
          });
          const topService = [...serviceCounts.entries()].sort(
            (left, right) =>
              right[1] - left[1] ||
              String(left[0]).localeCompare(String(right[0])),
          )[0];
          const averageTicket = accepted.length
            ? accepted.reduce(
                (sum, booking) => sum + Number(booking.total || 0),
                0,
              ) / accepted.length
            : 0;
          const pendingBalance = accepted.reduce(
            (sum, booking) => sum + Math.max(0, Number(booking.balance || 0)),
            0,
          );
          const overviewCard = (label, value, detail) => `
            <article class="payment-overview-card">
              <div class="payment-overview-heading">
                <span>${label}</span>
              </div>
              <strong class="payment-overview-value">${value}</strong>
              <small>${detail}</small>
            </article>`;
          const allCount = accepted.length;
          const tabs = [
            ["all", "All", allCount],
            ["due", "Needs Payment / Partial", dueCount],
            ["paid", "Paid", paidCount],
          ];
          const searchText = paymentSearch.trim().toLowerCase();
          const filtered = accepted
            .filter((booking) => {
              const status = paymentStatusOf(booking);
              const needsPayment = Number(booking.balance || 0) > 0;
              if (paymentFilterTab === "due" && !needsPayment) return false;
              if (paymentFilterTab === "paid" && status !== "paid") return false;
              if (
                paymentStatusFilter !== "all" &&
                status !== paymentStatusFilter
              ) {
                return false;
              }
              if (
                paymentDateFilter &&
                paymentDateOf(booking) !== paymentDateFilter
              ) {
                return false;
              }
              if (searchText) {
                const searchable = `${booking.customer || ""} ${booking.station || ""}`.toLowerCase();
                if (!searchable.includes(searchText)) return false;
              }
              return true;
            })
            .sort((left, right) => {
              const duePriority =
                Number(Number(right.balance || 0) > 0) -
                Number(Number(left.balance || 0) > 0);
              if (duePriority) return duePriority;
              if (paymentSort === "oldest") {
                return (
                  paymentDateOf(left).localeCompare(paymentDateOf(right)) ||
                  Number(left.id) - Number(right.id)
                );
              }
              if (paymentSort === "newest") {
                return (
                  paymentDateOf(right).localeCompare(paymentDateOf(left)) ||
                  Number(right.id) - Number(left.id)
                );
              }
              return (
                Number(right.balance || 0) - Number(left.balance || 0) ||
                paymentDateOf(right).localeCompare(paymentDateOf(left)) ||
                Number(right.id) - Number(left.id)
              );
            });
          const pageCount = Math.max(
            1,
            Math.ceil(filtered.length / paymentsPerPage),
          );
          paymentPage = Math.min(paymentPage, pageCount);
          const firstIndex = filtered.length
            ? (paymentPage - 1) * paymentsPerPage
            : 0;
          const pageRows = filtered.slice(
            firstIndex,
            firstIndex + paymentsPerPage,
          );
          const rows = pageRows
            .map((booking) => {
              const status = paymentStatusOf(booking);
              const due = Number(booking.balance || 0);
              const collected = Number(booking.collected || 0);
              const serviceName = [booking.service, ...(booking.addons || [])]
                .filter(Boolean)
                .map(esc)
                .join(" + ");
              const statusLabel =
                status === "paid"
                  ? '<span class="badge payment-status-paid">Paid</span>'
                  : status === "partial"
                    ? '<span class="badge payment-status-partial">Partial</span>'
                    : '<span class="badge payment-status-unpaid">Unpaid</span>';
              const amount = due > 0
                ? `<strong class="payment-balance-due">Balance Due: ${peso(due)}</strong>
                   <small>${peso(collected)} paid / ${peso(booking.total)} total</small>
                   ${Number(booking.discountAmount) > 0 ? `<small class="payment-discount-note">Coupon discount ${Number(booking.discountPercent)}% · −${peso(booking.discountAmount)}</small>` : ""}`
                : `<strong>${peso(booking.total)}</strong><small class="payment-settled">Settled</small>${Number(booking.discountAmount) > 0 ? `<small class="payment-discount-note">Coupon discount ${Number(booking.discountPercent)}% · −${peso(booking.discountAmount)}</small>` : ""}`;
              const action =
                due > 0
                  ? `<button class="btn btn-sm btn-pink payment-row-action" onclick="openPayment(${Number(booking.id)})${isOwner() ? "" : ";openStaffHub()"}"><i class="fa-solid fa-credit-card me-1" aria-hidden="true"></i>Record Payment</button>`
                  : `<button class="btn btn-sm btn-outline-dark payment-row-action" onclick="viewPaymentReceipt(${Number(booking.id)})"><i class="fa-regular fa-eye me-1" aria-hidden="true"></i>View Receipt</button>`;
              const transactionTime = booking.paidAt || booking.time || "";
              return `
                <tr class="${due > 0 ? "payment-row-due" : "payment-row-settled"}">
                  <td>
                    <strong>${esc(booking.station || "Station")}</strong>
                    <div class="payment-customer">${esc(booking.customer || "Customer")}</div>
                    <small class="text-muted">${esc(paymentDateLabel(paymentDateOf(booking)))}${transactionTime ? ` · ${esc(transactionTime)}` : ""}</small>
                  </td>
                  <td class="payment-service">${serviceName || "Service unavailable"}</td>
                  <td>${statusLabel}</td>
                  <td class="payment-amount-cell">${amount}</td>
                  <td class="text-end">${action}</td>
                </tr>`;
            })
            .join("");
          const visibleStart = filtered.length ? firstIndex + 1 : 0;
          const visibleEnd = Math.min(
            firstIndex + paymentsPerPage,
            filtered.length,
          );
          return `
            <section class="payments-view">
              <div class="payment-overview-grid">
                ${overviewCard("Total collected", peso(totalCollected), `Collected today · ${peso(todayCollection)}`)}
                ${overviewCard("Balance due", peso(pendingBalance), `${plural(dueCount, "booking", "bookings")} with an outstanding balance`)}
                ${overviewCard("Paid bookings", paidCount, "Payments settled")}
                ${overviewCard("Popular service", topService ? esc(topService[0]) : "—", topService ? `${plural(topService[1], "booking", "bookings")} · Average bill ${peso(averageTicket)}` : "No accepted bills yet")}
              </div>
              <div class="ws-card payment-bills-card">
                <div class="payment-bills-heading">
                  <div>
                    <h5 class="fw-bold mb-1">Bills &amp; payments</h5>
                    <p class="small text-muted mb-0">Outstanding balances are prioritized for follow-up.</p>
                  </div>
                </div>
                <div class="payment-filter-tabs" role="tablist" aria-label="Filter payment transactions">
                  ${tabs
                    .map(
                      ([key, label, count]) => `
                        <button type="button" class="payment-filter-tab ${paymentFilterTab === key ? "is-active" : ""}" role="tab" aria-selected="${paymentFilterTab === key}" onclick="setPaymentFilterTab('${key}')">
                          ${label}<span class="payment-filter-count">${count}</span>
                        </button>`,
                    )
                    .join("")}
                </div>
                <div class="payment-controls">
                  <label class="payment-search-control">
                    <span class="visually-hidden">Search customer or station</span>
                    <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
                    <input type="search" id="paymentSearch" value="${esc(paymentSearch)}" placeholder="Search customer or station" oninput="updatePaymentSearch(this.value)">
                  </label>
                  <label>
                    <span class="visually-hidden">Filter by date</span>
                    <input class="form-control form-control-sm" type="date" value="${esc(paymentDateFilter)}" aria-label="Filter by date" onchange="setPaymentDateFilter(this.value)">
                  </label>
                  <label>
                    <span class="visually-hidden">Filter by payment status</span>
                    <select class="form-select form-select-sm" aria-label="Filter by payment status" onchange="setPaymentStatusFilter(this.value)">
                      <option value="all" ${paymentStatusFilter === "all" ? "selected" : ""}>All statuses</option>
                      <option value="unpaid" ${paymentStatusFilter === "unpaid" ? "selected" : ""}>Unpaid</option>
                      <option value="partial" ${paymentStatusFilter === "partial" ? "selected" : ""}>Partial</option>
                      <option value="paid" ${paymentStatusFilter === "paid" ? "selected" : ""}>Paid</option>
                    </select>
                  </label>
                  <label>
                    <span class="visually-hidden">Sort payments</span>
                    <select class="form-select form-select-sm" aria-label="Sort payments" onchange="setPaymentSort(this.value)">
                      <option value="outstanding" ${paymentSort === "outstanding" ? "selected" : ""}>Outstanding balance</option>
                      <option value="newest" ${paymentSort === "newest" ? "selected" : ""}>Newest</option>
                      <option value="oldest" ${paymentSort === "oldest" ? "selected" : ""}>Oldest</option>
                    </select>
                  </label>
                </div>
                <div class="table-responsive payment-table-wrap">
                  <table class="table align-middle payment-table mb-0">
                    <thead>
                      <tr><th>Station / Customer</th><th>Service</th><th>Status</th><th>Amount</th><th class="text-end">Action</th></tr>
                    </thead>
                    <tbody>
                      ${rows || `<tr><td colspan="5" class="payment-empty-state">${accepted.length ? "No transactions match these filters." : "No accepted bills to show yet."}</td></tr>`}
                    </tbody>
                  </table>
                </div>
                <div class="payment-pagination">
                  <span class="small text-muted" role="status">Showing ${visibleStart}–${visibleEnd} of ${filtered.length}</span>
                  <div class="d-flex gap-2">
                    <button class="btn btn-sm btn-outline-secondary" type="button" onclick="setPaymentPage(${paymentPage - 1})" ${paymentPage <= 1 ? "disabled" : ""}>Previous</button>
                    <button class="btn btn-sm btn-outline-secondary" type="button" onclick="setPaymentPage(${paymentPage + 1})" ${paymentPage >= pageCount ? "disabled" : ""}>Next</button>
                  </div>
                </div>
              </div>
            </section>`;
        }

        window.setPaymentFilterTab = function (tab) {
          if (!["all", "due", "paid"].includes(tab)) return;
          paymentFilterTab = tab;
          paymentPage = 1;
          payingId = null;
          renderWs();
        };

        window.updatePaymentSearch = function (value) {
          paymentSearch = String(value || "");
          paymentPage = 1;
          renderWs();
          const input = document.getElementById("paymentSearch");
          if (input) {
            input.focus();
            input.setSelectionRange(paymentSearch.length, paymentSearch.length);
          }
        };

        window.setPaymentDateFilter = function (value) {
          paymentDateFilter = String(value || "");
          paymentPage = 1;
          renderWs();
        };

        window.setPaymentStatusFilter = function (value) {
          if (!["all", "unpaid", "partial", "paid"].includes(value)) return;
          paymentStatusFilter = value;
          paymentPage = 1;
          renderWs();
        };

        window.setPaymentSort = function (value) {
          if (!["outstanding", "newest", "oldest"].includes(value)) return;
          paymentSort = value;
          paymentPage = 1;
          renderWs();
        };

        window.setPaymentPage = function (page) {
          const nextPage = Number(page);
          if (!Number.isInteger(nextPage) || nextPage < 1) return;
          paymentPage = nextPage;
          renderWs();
        };

        function makePaymentRequestId() {
          return Array.from(window.crypto.getRandomValues(new Uint8Array(16)))
            .map((byte) => byte.toString(16).padStart(2, "0"))
            .join("");
        }

        window.markPaid = function (id) {
          const b = bookings.find((x) => x.id === id);
          if (!b || Number(b.balance || 0) <= 0 || !isStaffUser()) return;
          api(`/api/bookings/${id}/payment`, {
            method: "POST",
            body: {
              method: "Cash",
              received: Number(b.balance),
              requestId: makePaymentRequestId(),
            },
          })
            .then(({ booking }) => {
              replaceBooking(booking);
              renderBookingQueue();
              refreshWs();
            })
            .catch(fail);
        };

        function feedbackHtml() {
          const recent = reviewsData.slice(0, 10).map((review) => {
            const rating = Math.max(0, Math.min(5, Number(review.rating) || 0));
            const stars = Array.from({ length: 5 }, (_, index) =>
              `<i class="fa-${index < rating ? "solid" : "regular"} fa-star" aria-hidden="true"></i>`,
            ).join("");
            return `
              <article class="staff-feedback-review">
                <div class="staff-feedback-review-heading">
                  <div class="staff-feedback-review-author">
                    <strong>${esc(review.name)}</strong>
                    <span class="staff-feedback-station">${esc(review.station || "DJ Salon")}</span>
                  </div>
                  <div class="staff-feedback-stars" aria-label="${rating} out of 5 stars">${stars}</div>
                </div>
                <p>${esc(review.comment)}</p>
              </article>`;
          });
          if (!recent.length)
            return '<div class="staff-feedback-empty"><i class="fa-regular fa-comment-dots" aria-hidden="true"></i><strong>No guest reviews yet</strong><span>Customer ratings and comments will appear here.</span></div>';
          return recent.join("");
        }

        function paneFeedback() {
          const reviewCount = reviewsData.length;
          const average = reviewCount
            ? reviewsData.reduce(
                (total, review) => total + (Number(review.rating) || 0),
                0,
              ) / reviewCount
            : 0;
          const averageStars = Array.from({ length: 5 }, (_, index) =>
            `<i class="fa-${index < Math.round(average) ? "solid" : "regular"} fa-star" aria-hidden="true"></i>`,
          ).join("");
          const ratingBreakdown = [5, 4, 3, 2, 1]
            .map((rating) => {
              const count = reviewsData.filter(
                (review) => Number(review.rating) === rating,
              ).length;
              const percent = reviewCount
                ? Math.round((count / reviewCount) * 100)
                : 0;
              return `
                <div class="staff-feedback-breakdown-row">
                  <span>${rating}<i class="fa-solid fa-star" aria-hidden="true"></i></span>
                  <div class="staff-feedback-progress" role="progressbar" aria-label="${rating} star reviews" aria-valuenow="${percent}" aria-valuemin="0" aria-valuemax="100">
                    <span style="width: ${percent}%"></span>
                  </div>
                  <small>${count}</small>
                </div>`;
            })
            .join("");
          return `
            <section class="staff-feedback-page" aria-labelledby="staffFeedbackTitle">
              <header class="staff-feedback-hero">
                <span>Guest satisfaction</span>
                <h2 id="staffFeedbackTitle">Guest Feedback &amp; Reviews</h2>
                <p>See how customers feel about their DJ Salon experience.</p>
              </header>
              <div class="staff-feedback-layout">
                <section class="staff-feedback-summary" aria-labelledby="staffFeedbackSummaryTitle">
                  <h3 id="staffFeedbackSummaryTitle">Overall Service Quality</h3>
                  <p class="staff-feedback-summary-caption">Guest rating across all reviews</p>
                  <div class="staff-feedback-score">
                    <strong>${reviewCount ? average.toFixed(1) : "—"}</strong>
                    <span>/ 5</span>
                  </div>
                  <div class="staff-feedback-stars staff-feedback-average-stars" aria-label="${reviewCount ? `${average.toFixed(1)} out of 5 average rating` : "No ratings yet"}">${averageStars}</div>
                  <p class="staff-feedback-review-count">${plural(reviewCount, "guest review", "guest reviews")}</p>
                  <div class="staff-feedback-breakdown" aria-label="Rating distribution">${ratingBreakdown}</div>
                </section>
                <section class="staff-feedback-recent" aria-labelledby="staffRecentReviewsTitle">
                  <div class="staff-feedback-recent-heading">
                    <h3 id="staffRecentReviewsTitle"><i class="fa-solid fa-heart" aria-hidden="true"></i>Recent Guest Reviews</h3>
                    <span>${reviewCount}</span>
                  </div>
                  <div class="staff-feedback-review-list">${feedbackHtml()}</div>
                </section>
              </div>
            </section>`;
        }

        // ---- Task-oriented notifications ----
        function taskLines() {
          const pend = bookings.filter((b) => b.status === "Pending");
          const nB = pend.filter((b) => !b.addons.length).length,
            nA = pend.filter((b) => b.addons.length).length;
          const nP = bookings.filter(
            (b) => b.status === "Accepted" && !b.paid,
          ).length;
          const nCall = staffDeviceAlerts.filter(
            (alert) => alert.alertType === "call_staff",
          ).length;
          const nBilling = staffDeviceAlerts.filter(
            (alert) => alert.alertType === "billing",
          ).length;
          const nDeviceAddons = staffDeviceAlerts.filter(
            (alert) => alert.alertType === "addons",
          ).length;
          return [
            [
              nB,
              plural(nB, "pending booking", "pending bookings"),
              "fa-calendar-check",
              "warning",
            ],
            [
              nA,
              plural(nA, "add-on request", "add-on requests"),
              "fa-circle-plus",
              "warning",
            ],
            [
              nP,
              plural(
                nP,
                "accepted booking awaiting payment",
                "accepted bookings awaiting payment",
              ),
              "fa-credit-card",
              "danger",
            ],
            [nCall, plural(nCall, "call for staff", "calls for staff"), "fa-bell", "danger"],
            [nBilling, plural(nBilling, "billing request", "billing requests"), "fa-credit-card", "warning"],
            [nDeviceAddons, plural(nDeviceAddons, "station add-on request", "station add-on requests"), "fa-circle-plus", "warning"],
          ].filter((l) => l[0] > 0);
        }

        function updateTaskBadge() {
          const n = taskLines().reduce((t, l) => t + l[0], 0);
          $("#sideNav .task-badge, #roleNavBtns .task-badge, #tbBadge")
            .text(n)
            .toggleClass("d-none", n === 0);
        }

        // ---- Navigation ----
        function buildRoleNav() {
          const tabs = WS_TABS[currentUser.role];
          $("#roleNavBtns").html(
            tabs
              .map(
                ([k, label, ic]) => `
                    <button type="button" class="btn btn-sm ${wsTab === k ? "btn-pink" : "btn-outline-light"}" onclick="openWs('${k}')">
                        <i class="fa-solid ${ic} me-1"></i>${label}${k === "notifs" ? '<span class="task-badge badge rounded-pill bg-danger ms-1 d-none"></span>' : ""}
                    </button>`,
              )
              .join(""),
          );
          updateTaskBadge();
          buildSide();
        }

        window.openWs = function (tab) {
          if (
            !isStaffUser() ||
            !WS_TABS[currentUser.role].some(([key]) => key === tab)
          ) {
            return;
          }
          if (tab === "notifs" && wsTab !== "notifs") {
            bookingFilterTab = "all";
            bookingSelectedDate = "";
            bookingSearch = "";
            bookingSort = "priority";
            bookingPage = 1;
          }
          wsTab = tab;
          if (currentUser.role === "Owner") {
            saveOwnerWorkspaceTab(currentUser.username, tab);
          }
          buildRoleNav();
          renderWs();
        };

        window.toggleServiceStation = function () {
          if (!isOwner() || !stationStatusLoaded || stationStatusUpdateBusy) {
            return;
          }
          if (serviceStationActive) {
            bootstrap.Modal.getOrCreateInstance(
              document.getElementById("stationDeactivateModal"),
            ).show();
            return;
          }
          updateServiceStationStatus(true);
        };

        window.confirmStationDeactivation = function () {
          if (!isOwner() || !serviceStationActive) return;
          updateServiceStationStatus(false);
        };

        async function updateServiceStationStatus(active) {
          if (stationStatusUpdateBusy || active === serviceStationActive) return;
          stationStatusUpdateBusy = true;
          const confirmButton = $("#confirmStationDeactivationButton");
          const cancelButton = $("#cancelStationDeactivationButton");
          if (!active) {
            confirmButton.prop("disabled", true).text("Deactivating...");
            cancelButton.prop("disabled", true);
          }
          try {
            const result = await api("/api/settings/station", {
              method: "PUT",
              body: { active },
            });
            serviceStationActive = Boolean(result.active);
            if (!serviceStationActive) {
              bootstrap.Modal.getInstance(
                document.getElementById("stationDeactivateModal"),
              )?.hide();
            }
            renderWs();
            showToast(
              "Station status updated",
              `The single service station is now ${serviceStationActive ? "active" : "inactive"}.`,
              true,
            );
          } catch (error) {
            fail(error);
          } finally {
            stationStatusUpdateBusy = false;
            confirmButton
              .prop("disabled", false)
              .text("Deactivate station");
            cancelButton.prop("disabled", false);
          }
        };

        function refreshWs() {
          if (!isStaffUser() || !wsTab) return;
          updateTaskBadge();
          if (["notifs", "reports", "payments", "feedback"].includes(wsTab))
            renderWs(); // live panes; edit panes are left alone so typing isn't interrupted
        }

        window.acknowledgeStaffDeviceAlert = function (id) {
          if (!isStaffUser()) return;
          api(`/api/staff/device-alerts/${Number(id)}/acknowledge`, {
            method: "PATCH",
          })
            .then(({ alert }) => {
              staffDeviceAlerts = staffDeviceAlerts.filter(
                (item) => Number(item.id) !== Number(alert.id),
              );
              staffDeviceAlertsError = "";
              refreshWs();
            })
            .catch((error) => {
              staffDeviceAlertsError =
                error && error.message
                  ? error.message
                  : "The station alert could not be acknowledged.";
              refreshWs();
            });
        };

        function renderWs() {
          if (!isStaffUser() || !wsTab) return;
          if (revenueAnalyticsChart) {
            revenueAnalyticsChart.destroy();
            revenueAnalyticsChart = null;
          }
          const owner = isOwner();
          const T = {
            notifs: [
              owner ? "Bookings" : "Console",
              "Prioritized bookings, approvals, and balances.",
            ],
            payments: ["Payments", "Review and settle station bills."],
            services: [
              owner ? "Service Management" : "Manage Services",
              "Keep treatments, prices and descriptions up to date.",
            ],
            schedules: [
              "Staff Schedules",
              "Who is working, when, and at which station.",
            ],
            feedback: [
              "Guest Feedback",
              "Recent customer ratings and comments.",
            ],
            staff: ["Staff", "Schedules and registered accounts."],
            reports: ["Reports", "Revenue calendar and payment details."],
            settings: ["Settings", "Salon configuration and user activity."],
          }[wsTab];
          const panes = {
            payments: panePayments,
            feedback: paneFeedback,
            services: paneServices,
            schedules: () => paneSchedules(false),
            notifs: paneNotifs,
            staff: paneStaff,
            reports: paneReports,
            settings: paneSettings,
          };
          const pageHeading =
            wsTab === "feedback"
              ? ""
              : `<div class="d-flex justify-content-between align-items-center mb-3 flex-wrap gap-2">
                  <div><h4 class="m-0 font-heading">${T[0]}</h4><small class="text-muted">${T[1]}</small></div>
                  <span class="text-muted small">${new Date().toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" })}</span>
                </div>`;
          $("#wsBody").html(`
                    ${pageHeading}
                    ${owner && wsTab === "notifs" ? kpiStrip() : ""}
                    ${owner && wsTab === "notifs" ? stationAvailabilityPanel() : ""}
                    ${panes[wsTab]()}`);
          if (wsTab === "reports") renderRevenueAnalyticsChart();
          if (wsTab === "settings" && settingsTab === "salon" && owner) {
            loadCouponManager();
          }
        }

        // ---- SERVICES: table, edit, bulk actions ----
        let newServiceImagePreviewUrl = "";
        let editServiceImagePreviewUrl = "";
        let serviceEditTargetId = null;
        window.previewNewServiceImage = function (input) {
          const file = input.files && input.files[0];
          const preview = $("#nsImagePreview");
          if (newServiceImagePreviewUrl) {
            URL.revokeObjectURL(newServiceImagePreviewUrl);
            newServiceImagePreviewUrl = "";
          }
          if (!file) {
            preview.attr("src", "").addClass("d-none");
            $("#nsImagePreviewWrap").addClass("d-none");
            return;
          }
          const supportedTypes = ["image/jpeg", "image/png", "image/webp"];
          if (!supportedTypes.includes(file.type) || file.size > 5 * 1024 * 1024) {
            input.value = "";
            preview.attr("src", "").addClass("d-none");
            $("#nsImagePreviewWrap").addClass("d-none");
            showToast(
              "Photo not supported",
              "Choose a JPEG, PNG, or WebP photo no larger than 5 MB.",
              false,
            );
            return;
          }
          newServiceImagePreviewUrl = URL.createObjectURL(file);
          preview
            .attr("src", newServiceImagePreviewUrl)
            .removeClass("d-none");
          $("#nsImagePreviewWrap").removeClass("d-none");
        };
        function clearNewServiceImagePreview() {
          if (newServiceImagePreviewUrl) {
            URL.revokeObjectURL(newServiceImagePreviewUrl);
            newServiceImagePreviewUrl = "";
          }
        }

        function setEditServiceImagePreview(src) {
          const preview = $("#editSvcImagePreview");
          if (!src) {
            preview.attr("src", "").addClass("d-none");
            $("#editSvcImagePreviewWrap").addClass("d-none");
            return;
          }
          preview.attr("src", src).removeClass("d-none");
          $("#editSvcImagePreviewWrap").removeClass("d-none");
        }

        function clearEditServiceImagePreview() {
          if (editServiceImagePreviewUrl) {
            URL.revokeObjectURL(editServiceImagePreviewUrl);
            editServiceImagePreviewUrl = "";
          }
          setEditServiceImagePreview("");
        }

        window.previewEditServiceImage = function (input) {
          if (editServiceImagePreviewUrl) {
            URL.revokeObjectURL(editServiceImagePreviewUrl);
            editServiceImagePreviewUrl = "";
          }
          const file = input.files && input.files[0];
          if (!file) {
            setEditServiceImagePreview($("#editSvcImg").val().trim());
            return;
          }
          const supportedTypes = ["image/jpeg", "image/png", "image/webp"];
          if (!supportedTypes.includes(file.type) || file.size > 5 * 1024 * 1024) {
            input.value = "";
            setEditServiceImagePreview($("#editSvcImg").val().trim());
            showToast(
              "Photo not supported",
              "Choose a JPEG, PNG, or WebP photo no larger than 5 MB.",
              false,
            );
            return;
          }
          editServiceImagePreviewUrl = URL.createObjectURL(file);
          setEditServiceImagePreview(editServiceImagePreviewUrl);
        };

        window.previewEditServiceUrl = function (value) {
          if (!$("#editSvcImage")[0].files.length) {
            setEditServiceImagePreview(value.trim());
          }
        };

        function paneServices() {
          const rows = servicesData
            .map((s) => {
              const off = s.active === false;
              return `<tr class="${off ? "text-muted" : ""}">
                        <td><input type="checkbox" class="form-check-input svc-sel" value="${s.id}"></td>
                        <td class="fw-semibold">${esc(s.title)}</td>
                        <td style="width:130px"><input type="number" min="0" step="1" class="form-control form-control-sm inline-in" value="${s.price}" onchange="editSvc(${s.id}, 'price', this)"></td>
                        <td><input class="form-control form-control-sm inline-in" value="${esc(s.desc)}" onchange="editSvc(${s.id}, 'desc', this)"></td>
                        <td><button class="btn btn-sm ${off ? "btn-outline-secondary" : "btn-success"} py-0" style="min-width:78px" onclick="bulkSvc([${s.id}], ${off})">${off ? "Inactive" : "Active"}</button></td>
                        <td class="text-end text-nowrap">
                            <button class="btn btn-sm btn-outline-primary me-1" type="button" aria-label="Edit service" onclick="editService(${Number(s.id)})"><i class="fa-solid fa-pen-to-square me-1"></i>Edit</button>
                            <button class="btn btn-sm btn-outline-danger border-0" type="button" title="Delete" aria-label="Delete service" onclick="deleteService(${Number(s.id)})"><i class="fa-solid fa-trash"></i></button>
                        </td>
                    </tr>`;
            })
            .join("");
          const active = servicesData.filter((s) => s.active !== false).length;
          return `<div class="ws-card">
                    <div class="d-flex justify-content-between align-items-center flex-wrap gap-2 mb-3">
                        <div class="text-muted small"><strong>${active}</strong> active &middot; ${servicesData.length - active} inactive &middot; update price and description in the table, or edit service details and photo</div>
                        <div class="d-flex gap-2">
                            <button class="btn btn-sm btn-success" onclick="bulkSel(true)"><i class="fa-solid fa-toggle-on me-1"></i>Activate selected</button>
                            <button class="btn btn-sm btn-outline-secondary" onclick="bulkSel(false)"><i class="fa-solid fa-toggle-off me-1"></i>Deactivate selected</button>
                        </div>
                    </div>
                    <div class="table-responsive"><table class="table table-sm table-hover align-middle mb-3 tbl-compact">
                        <thead class="table-light"><tr><th style="width:36px"><input type="checkbox" class="form-check-input" onchange="$('.svc-sel').prop('checked', this.checked)"></th><th>Service</th><th>Price (₱)</th><th>Description</th><th>Status</th><th></th></tr></thead>
                        <tbody>${rows || '<tr><td colspan="6" class="text-center text-muted py-3">No services yet.</td></tr>'}</tbody>
                    </table></div>
                    <form class="row g-2 align-items-end border-top pt-3" onsubmit="addService(event)">
                        <div class="col-md-3"><input class="form-control form-control-sm" id="nsTitle" placeholder="New service name" required></div>
                        <div class="col-md-2"><input type="number" min="0" class="form-control form-control-sm" id="nsPrice" placeholder="Price (₱)" required></div>
                        <div class="col-md-3"><input class="form-control form-control-sm" id="nsDesc" placeholder="Description" required></div>
                        <div class="col-md-3">
                            <label class="form-label small fw-semibold mb-1" for="nsImage">Service photo</label>
                            <input class="form-control form-control-sm" id="nsImage" type="file" accept="image/jpeg,image/png,image/webp" onchange="previewNewServiceImage(this)">
                        </div>
                        <div class="col-md-1 d-grid"><button class="btn btn-sm btn-pink" type="submit">Add</button></div>
                        <div class="col-12"><input class="form-control form-control-sm" id="nsImg" placeholder="Image URL (optional; upload a photo or use a URL)"></div>
                        <div class="col-12 d-none" id="nsImagePreviewWrap">
                            <div class="service-image-preview">
                                <img class="d-none" id="nsImagePreview" alt="Selected service photo preview">
                                <span class="small text-muted">Photo preview</span>
                            </div>
                        </div>
                    </form>
                </div>`;
        }

        window.editService = function (id) {
          if (!isStaffUser()) return;
          const service = servicesData.find(
            (item) => Number(item.id) === Number(id),
          );
          if (!service) return;
          serviceEditTargetId = Number(service.id);
          clearEditServiceImagePreview();
          $("#editServiceTitle").text(`Edit ${service.title}`);
          $("#editSvcTitle").val(service.title);
          $("#editSvcPrice").val(service.price);
          $("#editSvcDesc").val(service.desc);
          $("#editSvcImg").val(service.img || "");
          $("#editSvcImage").val("");
          $("#saveServiceEditButton")
            .prop("disabled", false)
            .text("Save changes");
          setEditServiceImagePreview(service.img || "");
          bootstrap.Modal.getOrCreateInstance(
            document.getElementById("editServiceModal"),
          ).show();
        };

        window.saveServiceEdit = function (event) {
          event.preventDefault();
          if (!isStaffUser() || !serviceEditTargetId) return;
          const title = $("#editSvcTitle").val().trim();
          const priceValue = $("#editSvcPrice").val();
          const price = Number(priceValue);
          const description = $("#editSvcDesc").val().trim();
          if (
            !title ||
            !description ||
            priceValue === "" ||
            !Number.isFinite(price) ||
            price < 0 ||
            price > 1_000_000
          ) {
            showToast(
              "Not saved",
              "Enter a service name, a valid price, and a description.",
              false,
            );
            return;
          }

          const id = serviceEditTargetId;
          const formData = new FormData();
          formData.append("title", title);
          formData.append("price", String(price));
          formData.append("desc", description);
          formData.append("img", $("#editSvcImg").val().trim());
          const imageFile = $("#editSvcImage")[0].files[0];
          if (imageFile) formData.append("image", imageFile);

          const button = $("#saveServiceEditButton");
          button.prop("disabled", true).text("Saving...");
          apiFormData(
            `/api/services/${id}`,
            formData,
            "The service could not be updated.",
            "PATCH",
          )
            .then(({ service }) => {
              const serviceIndex = servicesData.findIndex(
                (item) => Number(item.id) === Number(service.id),
              );
              if (serviceIndex >= 0) servicesData[serviceIndex] = service;
              else servicesData.push(service);
              renderServices();
              renderWs();
              bootstrap.Modal.getInstance(
                document.getElementById("editServiceModal"),
              )?.hide();
            })
            .catch((error) => {
              button.prop("disabled", false).text("Save changes");
              fail(error);
            });
        };

        $("#editServiceModal").on("hidden.bs.modal", () => {
          clearEditServiceImagePreview();
          $("#editSvcImage").val("");
          $("#saveServiceEditButton")
            .prop("disabled", false)
            .text("Save changes");
          serviceEditTargetId = null;
        });

        window.editSvc = function (id, field, el) {
          const s = servicesData.find((x) => x.id === id);
          if (!s) return;
          const v = el.value.trim();
          if (
            (field === "price" &&
              (v === "" || isNaN(parseFloat(v)) || parseFloat(v) < 0)) ||
            (field === "desc" && !v)
          ) {
            showToast(
              "Not saved",
              field === "price"
                ? "Price must be a number, 0 or higher."
                : "Description cannot be empty.",
              false,
            );
            renderWs();
            return;
          }
          const payload =
            field === "price" ? { price: parseFloat(v) } : { desc: v };
          api(`/api/services/${id}`, { method: "PATCH", body: payload })
            .then(() => {
              if (field === "price") s.price = parseFloat(v);
              else s.desc = v;
              renderServices();
              el.classList.add("is-valid");
              setTimeout(() => el.classList.remove("is-valid"), 1200);
            })
            .catch((error) => {
              fail(error);
              renderWs();
            });
        };

        window.bulkSvc = function (ids, activate) {
          api("/api/services/bulk", {
            method: "POST",
            body: { ids, active: activate },
          })
            .then(() => {
              servicesData.forEach((s) => {
                if (ids.includes(s.id)) s.active = activate;
              });
              renderServices();
              renderWs();
            })
            .catch(fail);
        };

        window.bulkSel = function (activate) {
          const ids = $(".svc-sel:checked")
            .map(function () {
              return parseInt(this.value);
            })
            .get();
          if (!ids.length) {
            showToast(
              "Nothing selected",
              "Tick one or more services first.",
              false,
            );
            return;
          }
          bulkSvc(ids, activate);
        };

        window.addService = function (e) {
          e.preventDefault();
          const formData = new FormData();
          formData.append("title", $("#nsTitle").val().trim());
          formData.append("price", String($("#nsPrice").val()));
          formData.append("desc", $("#nsDesc").val().trim());
          formData.append("img", $("#nsImg").val().trim());
          const imageFile = $("#nsImage")[0].files[0];
          if (imageFile) formData.append("image", imageFile);
          apiFormData(
            "/api/services",
            formData,
            "The service could not be added.",
          )
            .then(({ service }) => {
              clearNewServiceImagePreview();
              servicesData.push(service);
              renderServices();
              renderWs();
            })
            .catch(fail);
        };

        let serviceDeleteTargetId = null;
        window.deleteService = function (id) {
          if (!isStaffUser()) return;
          const service = servicesData.find(
            (item) => Number(item.id) === Number(id),
          );
          if (!service) return;
          serviceDeleteTargetId = Number(service.id);
          $("#deleteServiceName").text(service.title);
          $("#confirmDeleteServiceButton")
            .prop("disabled", false)
            .text("Delete service");
          $("#cancelDeleteServiceButton").prop("disabled", false);
          bootstrap.Modal.getOrCreateInstance(
            document.getElementById("deleteServiceModal"),
          ).show();
        };

        window.confirmDeleteService = function () {
          if (!isStaffUser() || !serviceDeleteTargetId) return;
          const id = serviceDeleteTargetId;
          const button = $("#confirmDeleteServiceButton");
          button.prop("disabled", true).text("Deleting...");
          $("#cancelDeleteServiceButton").prop("disabled", true);
          api(`/api/services/${id}`, { method: "DELETE" })
            .then(() => {
              serviceDeleteTargetId = null;
              bootstrap.Modal.getInstance(
                document.getElementById("deleteServiceModal"),
              )?.hide();
              servicesData = servicesData.filter((x) => x.id !== id);
              renderServices();
              renderWs();
            })
            .catch((error) => {
              button.prop("disabled", false).text("Delete service");
              $("#cancelDeleteServiceButton").prop("disabled", false);
              fail(error);
            });
        };

        // ---- NOTIFICATIONS (staff) ----
        let bookingFilterTab = "all";
        let bookingSelectedDate = today();
        let bookingSearch = "";
        let bookingSort = "priority";
        let bookingPage = 1;
        const bookingsPerPage = 5;

        function bookingAppointmentTimestamp(booking) {
          const date = String(booking.appointmentDate || "").slice(0, 10);
          const time = String(booking.appointmentTime || "").slice(0, 5);
          if (
            !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
            !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)
          ) {
            return null;
          }
          const [year, month, day] = date.split("-").map(Number);
          const [hour, minute] = time.split(":").map(Number);
          const timestamp = new Date(
            year,
            month - 1,
            day,
            hour,
            minute,
          ).getTime();
          return Number.isFinite(timestamp) ? timestamp : null;
        }

        function bookingCountdownText(booking, now = Date.now()) {
          const start = bookingAppointmentTimestamp(booking);
          if (start === null) return "";
          const difference = start - now;
          const minutes = Math.ceil(Math.abs(difference) / 60000);
          const hours = Math.floor(minutes / 60);
          const remainder = minutes % 60;
          const duration = hours ? `${hours}h ${remainder}m` : `${minutes}m`;
          if (difference < 0) return `Started ${duration} ago`;
          if (minutes === 0) return "Starting now";
          return `In ${duration}`;
        }

        function bookingPriority(booking, now = Date.now()) {
          const start = bookingAppointmentTimestamp(booking);
          if (booking.status === "Pending") {
            return { key: "high", label: "High / Urgent", rank: 0 };
          }
          if (
            booking.status === "Accepted" &&
            start !== null &&
            start >= now &&
            start - now <= 2 * 60 * 60 * 1000
          ) {
            return { key: "high", label: "High / Urgent", rank: 0 };
          }
          if (
            booking.status === "Accepted" &&
            Number(booking.balance || 0) > 0
          ) {
            return { key: "action", label: "Action Needed", rank: 1 };
          }
          if (booking.status === "Accepted") {
            return { key: "normal", label: "Normal", rank: 2 };
          }
          return { key: "closed", label: "Closed", rank: 3 };
        }

        function bookingScheduleDate(booking) {
          return String(
            booking.appointmentDate || booking.date || "",
          ).slice(0, 10);
        }

        function bookingScheduleDateLabel(date) {
          if (date === today()) return "Today";
          const tomorrow = new Date();
          tomorrow.setDate(tomorrow.getDate() + 1);
          if (date === isoDate(tomorrow)) return "Tomorrow";
          return paymentDateLabel(date);
        }

        function bookingAppointmentTimeLabel(time) {
          const value = String(time || "").slice(0, 5);
          if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) {
            return String(time || "");
          }
          const [hour, minute] = value.split(":").map(Number);
          const date = new Date();
          date.setHours(hour, minute, 0, 0);
          return date.toLocaleTimeString("en-US", {
            hour: "numeric",
            minute: "2-digit",
          });
        }

        function bookingScheduleMarkup(booking, now) {
          const date = bookingScheduleDate(booking);
          const time = booking.appointmentTime
            ? bookingAppointmentTimeLabel(booking.appointmentTime)
            : booking.time || "";
          const summary = date
            ? `${bookingScheduleDateLabel(date)}${time ? ` · ${time}` : ""}`
            : bookingAppointmentText(booking);
          const countdown = bookingCountdownText(booking, now);
          return `<div class="booking-schedule">
            <span>${esc(summary)}</span>
            ${countdown ? `<small data-booking-countdown="${Number(booking.id)}">${esc(countdown)}</small>` : ""}
          </div>`;
        }

        function bookingPaymentStatusLabel(booking) {
          return {
            unpaid: "Unpaid",
            for_verification: "Receipt awaiting verification",
            partial_paid: "Partially paid",
            paid: "Paid in full",
          }[booking.paymentStatus] || "Unpaid";
        }

        window.updateBookingSearch = function (value) {
          bookingSearch = String(value || "");
          bookingPage = 1;
          renderWs();
          const input = document.getElementById("bookingSearch");
          if (input) {
            input.focus();
            input.setSelectionRange(bookingSearch.length, bookingSearch.length);
          }
        };

        window.setBookingFilterTab = function (tab) {
          if (!["all", "action", "balance", "addons"].includes(tab)) {
            return;
          }
          bookingFilterTab =
            tab === bookingFilterTab && tab !== "all" ? "all" : tab;
          bookingPage = 1;
          renderWs();
        };

        window.setBookingDateFilter = function (date) {
          if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return;
          bookingSelectedDate = date || "";
          bookingPage = 1;
          renderWs();
        };

        window.setBookingDateQuick = function (date) {
          if (date === "today") {
            bookingSelectedDate = today();
          } else if (date === "tomorrow") {
            const tomorrow = new Date();
            tomorrow.setDate(tomorrow.getDate() + 1);
            bookingSelectedDate = isoDate(tomorrow);
          } else if (date === "all") {
            bookingSelectedDate = "";
          } else {
            return;
          }
          bookingPage = 1;
          renderWs();
        };

        window.setBookingSort = function (sort) {
          if (!["priority", "newest", "oldest"].includes(sort)) return;
          bookingSort = sort;
          bookingPage = 1;
          renderWs();
        };

        window.setBookingPage = function (page) {
          const nextPage = Number(page);
          if (!Number.isInteger(nextPage) || nextPage < 1) return;
          bookingPage = nextPage;
          renderWs();
        };

        window.collectBookingFromQueue = function (id) {
          if (!isStaffUser()) return;
          openPayment(Number(id));
          if (!isOwner()) openStaffHub();
        };

        function paneNotifs() {
          const now = Date.now();
          const all = bookings.filter((booking) => !booking.sample);
          const dateScopedBookings = all.filter(
            (booking) =>
              !bookingSelectedDate ||
              bookingScheduleDate(booking) === bookingSelectedDate,
          );
          const tomorrow = new Date();
          tomorrow.setDate(tomorrow.getDate() + 1);
          const tomorrowKey = isoDate(tomorrow);
          const counts = {
            action: dateScopedBookings.filter((booking) =>
              ["high", "action"].includes(bookingPriority(booking, now).key),
            ).length,
            balance: dateScopedBookings.filter(
              (booking) =>
                booking.status === "Accepted" &&
                Number(booking.balance || 0) > 0,
            ).length,
            addons: dateScopedBookings.filter(
              (booking) => (booking.addons || []).length > 0,
            ).length,
            today: all.filter(
              (booking) => bookingScheduleDate(booking) === today(),
            ).length,
            tomorrow: all.filter(
              (booking) => bookingScheduleDate(booking) === tomorrowKey,
            ).length,
            allDates: all.length,
          };
          const searchText = bookingSearch.trim().toLowerCase();
          const filtered = all
            .filter((booking) => {
              const priority = bookingPriority(booking, now);
              if (
                bookingSelectedDate &&
                bookingScheduleDate(booking) !== bookingSelectedDate
              ) {
                return false;
              }
              if (
                bookingFilterTab === "action" &&
                !["high", "action"].includes(priority.key)
              ) {
                return false;
              }
              if (
                bookingFilterTab === "balance" &&
                !(booking.status === "Accepted" &&
                  Number(booking.balance || 0) > 0)
              ) {
                return false;
              }
              if (
                bookingFilterTab === "addons" &&
                !(booking.addons || []).length
              ) {
                return false;
              }
              if (searchText) {
                const searchable = [
                  booking.customer,
                  booking.station,
                  booking.service,
                  ...(booking.addons || []),
                ]
                  .filter(Boolean)
                  .join(" ")
                  .toLowerCase();
                if (!searchable.includes(searchText)) return false;
              }
              return true;
            })
            .sort((left, right) => {
              const priorityDifference =
                bookingPriority(left, now).rank -
                bookingPriority(right, now).rank;
              if (priorityDifference) return priorityDifference;
              const leftAppointment =
                bookingAppointmentTimestamp(left) ?? Number.MAX_SAFE_INTEGER;
              const rightAppointment =
                bookingAppointmentTimestamp(right) ?? Number.MAX_SAFE_INTEGER;
              if (bookingSort === "newest") {
                return (
                  String(right.date || "").localeCompare(
                    String(left.date || ""),
                  ) || Number(right.id) - Number(left.id)
                );
              }
              if (bookingSort === "oldest") {
                return (
                  String(left.date || "").localeCompare(
                    String(right.date || ""),
                  ) || Number(left.id) - Number(right.id)
                );
              }
              return (
                leftAppointment - rightAppointment ||
                String(right.date || "").localeCompare(
                  String(left.date || ""),
                ) ||
                Number(right.id) - Number(left.id)
              );
            });
          const pageCount = Math.max(
            1,
            Math.ceil(filtered.length / bookingsPerPage),
          );
          bookingPage = Math.min(bookingPage, pageCount);
          const firstIndex = filtered.length
            ? (bookingPage - 1) * bookingsPerPage
            : 0;
          const pageBookings = filtered.slice(
            firstIndex,
            firstIndex + bookingsPerPage,
          );
          const visibleStart = filtered.length ? firstIndex + 1 : 0;
          const visibleEnd = Math.min(
            firstIndex + bookingsPerPage,
            filtered.length,
          );
          const cards = pageBookings
            .map((booking) => {
              const priority = bookingPriority(booking, now);
              const due = Math.max(0, Number(booking.balance || 0));
              const verifiedOnline =
                booking.bookingType !== "online" ||
                ["partial_paid", "paid"].includes(booking.paymentStatus);
              const itemNames = [booking.service, ...(booking.addons || [])]
                .filter(Boolean)
                .map(esc)
                .join(" + ");
              const discountSummary =
                Number(booking.discountAmount) > 0
                  ? `<div class="small text-success mt-1">${esc(booking.couponTitle || "Coupon")} · ${Number(booking.discountPercent)}% off · saved ${peso(booking.discountAmount)}</div>`
                  : "";
              const priorityClass = `booking-priority-${priority.key}`;
              const priorityBadge = ["high", "action"].includes(priority.key)
                ? `<span class="booking-priority-badge ${priorityClass}">${esc(priority.label)}</span>`
                : "";
              const isCancelled =
                booking.status === "Cancelled" ||
                (booking.status === "Rejected" &&
                  Boolean(booking.cancellationReason));
              const statusBadge = isCancelled
                ? '<span class="booking-status-badge booking-status-cancelled">Cancelled</span>'
                : booking.paymentStatus === "for_verification"
                  ? '<span class="booking-status-badge booking-status-review">Receipt review</span>'
                  : booking.status === "Pending"
                    ? '<span class="booking-status-badge booking-status-pending">Pending approval</span>'
                    : "";
              const balanceText =
                isCancelled
                  ? booking.hasRefundProof
                    ? "Refund proof recorded"
                    : "Cancelled"
                  : due > 0
                  ? `Balance due: ${peso(due)}`
                  : booking.status === "Accepted"
                    ? "Paid in full"
                    : bookingPaymentStatusLabel(booking);
              const receiptAction =
                booking.hasPaymentProof || (booking.payments || []).length
                  ? `<button class="btn btn-sm btn-outline-dark" onclick="viewPaymentReceipt(${Number(booking.id)})"><i class="fa-regular fa-eye me-1"></i>View Receipt</button>`
                  : "";
              const cancellationDetailsAction =
                isCancelled &&
                booking.cancellationReason &&
                booking.hasRefundProof
                  ? `<button class="btn btn-sm btn-outline-danger" onclick="viewCancellationDetails(${Number(booking.id)})"><i class="fa-solid fa-receipt me-1"></i>View cancellation details</button>`
                  : "";
              const verifyAction =
                booking.status === "Pending" &&
                booking.bookingType === "online" &&
                booking.paymentStatus === "for_verification"
                  ? `<button class="btn btn-sm btn-outline-success" onclick="verifyBookingReceipt(${Number(booking.id)})"><i class="fa-solid fa-check me-1"></i>Verify</button>`
                  : "";
              const decisionActions =
                booking.status === "Pending"
                  ? `<button class="btn btn-sm btn-success" ${verifiedOnline ? "" : 'disabled title="Verify the receipt before accepting"'} onclick="decideBooking(${Number(booking.id)}, 'Accepted')">Accept</button>
                     <button class="btn btn-sm btn-outline-danger" onclick="openCancellationModal(${Number(booking.id)})">Cancel</button>`
                  : "";
              const collectAction =
                booking.status === "Accepted" && due > 0
                  ? `<button class="btn btn-sm btn-pink" onclick="collectBookingFromQueue(${Number(booking.id)})"><i class="fa-solid fa-credit-card me-1"></i>Collect ${peso(due)}</button>`
                  : "";
              return `
                <article class="booking-list-card booking-priority-${priority.key}" data-booking-card="${Number(booking.id)}" data-priority="${priority.key}">
                  <div class="booking-card-main">
                    <div class="booking-row-top">
                      <div class="booking-customer-line">
                        <strong>${esc(booking.customer || "Customer")}</strong>
                        <span aria-hidden="true">·</span>
                        <span class="booking-station">${esc(booking.station || "Station")}</span>
                      </div>
                      ${bookingScheduleMarkup(booking, now)}
                    </div>
                    <div class="booking-service-name">${itemNames || "Service unavailable"}</div>
                    ${discountSummary}
                  </div>
                  <div class="booking-card-badges">${statusBadge}${priorityBadge}</div>
                  <div class="booking-row-side">
                    <div class="booking-balance-line ${due > 0 ? "has-balance" : "is-settled"}">${esc(balanceText)}</div>
                    <div class="booking-card-actions">
                      ${receiptAction}${cancellationDetailsAction}${verifyAction}${decisionActions}${collectAction}
                    </div>
                  </div>
                </article>`;
            })
            .join("");
          const todaySelected = bookingSelectedDate === today();
          const tomorrowSelected = bookingSelectedDate === tomorrowKey;
          const bookingFilters = [
            ["today", "Today", counts.today, "date"],
            ["action", "Action Needed", counts.action, "status"],
            ["balance", "Balance Due", counts.balance, "status"],
            ["addons", "Add-ons", counts.addons, "status"],
            ["tomorrow", "Tomorrow", counts.tomorrow, "date"],
            ["all", "All Dates", counts.allDates, "date"],
          ]
            .map(
              ([key, label, count, type]) => {
                const active =
                  type === "date"
                    ? key === "today"
                      ? todaySelected
                      : key === "tomorrow"
                        ? tomorrowSelected
                        : !bookingSelectedDate
                    : bookingFilterTab === key;
                const handler =
                  type === "date"
                    ? `setBookingDateQuick('${key}')`
                    : `setBookingFilterTab('${key}')`;
                return `
                  <button type="button" class="booking-filter-pill ${active ? "is-active" : ""}" aria-pressed="${active}" onclick="${handler}">
                    ${label}<span>${count}</span>
                  </button>`;
              },
            )
            .join("");
          const activeDeviceAlerts = staffDeviceAlerts
            .filter((alert) => alert.status === "active")
            .map(
              (alert) => `<div class="d-flex align-items-center justify-content-between gap-3 border rounded-3 p-3">
                <div>
                  <strong>${esc(staffDeviceAlertLabels[alert.alertType] || "Station alert")}</strong>
                  <div class="small text-muted">${esc(alert.station)} · ${esc(alert.createdAt)}</div>
                </div>
                <button class="btn btn-sm btn-outline-success rounded-pill" type="button" onclick="acknowledgeStaffDeviceAlert(${Number(alert.id)})">Done</button>
              </div>`,
            )
            .join("");
          const deviceAlertPanel = `
            <section class="ws-card mb-3" aria-labelledby="stationAlertsHeading">
              <div class="d-flex justify-content-between align-items-center mb-2">
                <h6 class="fw-bold m-0" id="stationAlertsHeading">Station button alerts</h6>
                <span class="badge rounded-pill ${staffDeviceAlerts.length ? "bg-danger" : "bg-secondary"}">${staffDeviceAlerts.length} active</span>
              </div>
              <p class="small text-muted mb-3">Red: call staff · Green: billing · Blue: add-on</p>
              ${staffDeviceAlertsError ? `<div class="alert alert-danger py-2" role="alert">${esc(staffDeviceAlertsError)}</div>` : ""}
              <div class="d-grid gap-2">${activeDeviceAlerts || '<div class="small text-muted">No active station alerts.</div>'}</div>
            </section>`;
          return `${deviceAlertPanel}${isOwner() ? "" : consoleKpi()}
            <section class="booking-dashboard">
              <div class="booking-dashboard-controls">
                <div class="booking-filter-pills" role="group" aria-label="Booking status and date filters">
                  ${bookingFilters}
                </div>
                <div class="booking-search-sort">
                  <label class="booking-search">
                    <span class="visually-hidden">Search customer, station, or service</span>
                    <i class="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
                    <input type="search" id="bookingSearch" value="${esc(bookingSearch)}" placeholder="Search customer, station, or service" oninput="updateBookingSearch(this.value)">
                  </label>
                  <label class="booking-date-control">
                    <span class="visually-hidden">Appointment date (DD/MM/YYYY)</span>
                    <input type="date" lang="en-GB" value="${esc(bookingSelectedDate)}" aria-label="Appointment date, DD/MM/YYYY" onchange="setBookingDateFilter(this.value)">
                  </label>
                  <label>
                    <span class="visually-hidden">Sort bookings</span>
                    <select class="form-select form-select-sm" aria-label="Sort bookings" onchange="setBookingSort(this.value)">
                      <option value="priority" ${bookingSort === "priority" ? "selected" : ""}>Priority First</option>
                      <option value="newest" ${bookingSort === "newest" ? "selected" : ""}>Newest</option>
                      <option value="oldest" ${bookingSort === "oldest" ? "selected" : ""}>Oldest</option>
                    </select>
                  </label>
                </div>
              </div>
              <div class="booking-list">
                ${cards || `<div class="booking-empty-state">${all.length ? "No bookings match these filters." : "No bookings yet."}</div>`}
              </div>
              <nav class="booking-pagination" aria-label="Booking list pages">
                <span>Showing ${visibleStart}–${visibleEnd} of ${filtered.length}</span>
                <div>
                  <button type="button" class="btn btn-sm btn-outline-dark" ${bookingPage <= 1 ? "disabled" : ""} onclick="setBookingPage(${bookingPage - 1})">Previous</button>
                  <button type="button" class="btn btn-sm btn-outline-dark" ${bookingPage >= pageCount ? "disabled" : ""} onclick="setBookingPage(${bookingPage + 1})">Next</button>
                </div>
              </nav>
              <footer class="booking-dashboard-footer">
                <button class="btn btn-outline-dark" type="button" onclick="openWs('payments')"><i class="fa-solid fa-credit-card me-1"></i>Payments</button>
                <button class="btn btn-pink" type="button" onclick="openWalkInBooking()"><i class="fa-solid fa-store me-1"></i>New Walk-In</button>
              </footer>
            </section>`;
        }

        function refreshBookingCountdowns() {
          if (!isStaffUser() || wsTab !== "notifs" || document.hidden) return;
          const now = Date.now();
          let priorityChanged = false;
          document.querySelectorAll("[data-booking-card]").forEach((card) => {
            const bookingId = Number(card.getAttribute("data-booking-card"));
            const booking = bookings.find(
              (item) => Number(item.id) === bookingId,
            );
            if (!booking) return;
            const priority = bookingPriority(booking, now);
            if (card.getAttribute("data-priority") !== priority.key) {
              priorityChanged = true;
            }
            const countdown = card.querySelector("[data-booking-countdown]");
            if (countdown) {
              countdown.textContent = bookingCountdownText(booking, now);
            }
          });
          if (!priorityChanged) return;
          const restoreSearchFocus =
            document.activeElement?.id === "bookingSearch";
          const selection = restoreSearchFocus
            ? document.activeElement.selectionStart
            : null;
          renderWs();
          if (restoreSearchFocus) {
            const search = document.getElementById("bookingSearch");
            if (search) {
              search.focus();
              if (selection !== null) {
                search.setSelectionRange(selection, selection);
              }
            }
          }
        }

        // ---- SCHEDULES ----
        function getSched(u) {
          let s = schedules.find((x) => x.user === u.username);
          if (!s) {
            s = {
              user: u.username,
              days: ["Mon", "Tue", "Wed", "Thu", "Fri"],
              start: "09:00",
              end: "18:00",
              configured: false,
              request: null,
            };
            schedules.push(s);
          }
          if (!s.draft) {
            const proposed =
              s.request && s.request.status !== "Finalized" ? s.request : s;
            s.draft = {
              days: [...(proposed.days || [])],
              start: proposed.start || "09:00",
              end: proposed.end || "18:00",
            };
          }
          return s;
        }

        const formatScheduleDays = (days) =>
          DAYS.filter((day) => (days || []).includes(day)).join(", ") ||
          "No days selected";
        const sameScheduleDraft = (schedule) => {
          if (!schedule.request) return false;
          const draftDays = DAYS.filter((day) =>
            schedule.draft.days.includes(day),
          );
          const requestDays = DAYS.filter((day) =>
            schedule.request.days.includes(day),
          );
          return (
            draftDays.join(",") === requestDays.join(",") &&
            schedule.draft.start === schedule.request.start &&
            schedule.draft.end === schedule.request.end
          );
        };

        function paneSchedules(editable) {
          const staffAccounts = registeredUsers
            .filter((u) => u.role === "Staff")
            .filter(
              (u) =>
                editable ||
                (currentUser && u.username === currentUser.username),
            );
          if (
            !editable &&
            currentUser &&
            !staffAccounts.some((u) => u.username === currentUser.username)
          ) {
            staffAccounts.push({
              ...currentUser,
              role: "Staff",
            });
          }
          const rows = staffAccounts
            .map((u) => {
              const i = registeredUsers.indexOf(u),
                s = getSched(u);
              const me = currentUser && currentUser.username === u.username;
              const request = s.request;
              const requestStatus = request ? request.status : "";
              const displayedSchedule =
                request && requestStatus !== "Finalized" ? request : s;
              const days = DAYS.map(
                (d) =>
                  `<button class="btn btn-sm py-0 px-2 ${s.draft.days.includes(d) ? "btn-pink" : "btn-outline-secondary"}" ${editable ? `onclick="toggleDay(${i}, '${d}')"` : "disabled"}>${d}</button>`,
              ).join(" ");
              const time = editable
                ? `<input type="time" class="form-control form-control-sm inline-in d-inline-block" style="width:110px" value="${esc(s.draft.start)}" onchange="setSched(${i}, 'start', this.value)"> &ndash; <input type="time" class="form-control form-control-sm inline-in d-inline-block" style="width:110px" value="${esc(s.draft.end)}" onchange="setSched(${i}, 'end', this.value)">`
                : `${esc(displayedSchedule.start)} &ndash; ${esc(displayedSchedule.end)}`;
              const station = `<span class="badge bg-light text-dark border">${defaultBookingStation}</span>`;
              let status = s.configured
                ? '<span class="badge bg-success-subtle text-success">Confirmed</span>'
                : '<span class="badge bg-secondary-subtle text-secondary">No confirmed schedule</span>';
              if (requestStatus === "Pending") {
                status = '<span class="badge bg-warning-subtle text-warning-emphasis">Pending</span><div class="small mt-1">Waiting for staff confirmation.</div>';
              } else if (requestStatus === "Available") {
                status = '<span class="badge bg-success-subtle text-success">Available</span><div class="small mt-1">Staff confirmed availability.</div>';
              } else if (requestStatus === "Unavailable") {
                status = '<span class="badge bg-danger-subtle text-danger">Unavailable</span><div class="small mt-1">Staff cannot work this schedule.</div>';
              } else if (requestStatus === "Finalized") {
                status = '<span class="badge bg-success-subtle text-success">Confirmed</span>';
              }
              if (editable) {
                const requestDetails =
                  request && requestStatus !== "Finalized"
                    ? `<div class="small text-muted mt-1">Requested: ${esc(formatScheduleDays(request.days))}, ${esc(request.start)}–${esc(request.end)}</div>`
                    : "";
                const confirmedDetails =
                  s.configured && requestStatus !== "Finalized"
                    ? `<div class="small text-muted mt-1">Current: ${esc(formatScheduleDays(s.days))}, ${esc(s.start)}–${esc(s.end)}</div>`
                    : "";
                let action = "";
                if (requestStatus === "Available" && sameScheduleDraft(s)) {
                  action = `<button type="button" class="btn btn-sm btn-pink mt-2" onclick="finalizeSched(${i})">Finalize confirmed schedule</button>`;
                } else {
                  const pendingUnchanged =
                    requestStatus === "Pending" && sameScheduleDraft(s);
                  const label =
                    requestStatus === "Unavailable"
                      ? "Request another schedule"
                      : requestStatus === "Available"
                        ? "Request changed schedule"
                        : requestStatus === "Pending"
                          ? "Request updated schedule"
                          : "Request staff availability";
                  action = `<button type="button" class="btn btn-sm btn-outline-pink mt-2" onclick="requestSched(${i})" ${pendingUnchanged ? "disabled" : ""}>${pendingUnchanged ? "Awaiting staff response" : label}</button>`;
                }
                status = `${status}${requestDetails}${confirmedDetails}<div>${action}</div>`;
              } else if (me && requestStatus === "Pending") {
                status = `<span class="badge bg-warning-subtle text-warning-emphasis">Pending</span>
                  <div class="small mt-1">Confirm this proposed weekly schedule:</div>
                  <div class="small text-muted">${esc(formatScheduleDays(request.days))}, ${esc(request.start)}–${esc(request.end)}</div>
                  <div class="d-flex gap-2 mt-2">
                    <button type="button" class="btn btn-sm btn-pink" onclick="respondSched(${request.id}, 'Available')">Available</button>
                    <button type="button" class="btn btn-sm btn-outline-danger" onclick="respondSched(${request.id}, 'Unavailable')">Unavailable</button>
                  </div>`;
              } else if (requestStatus === "Available") {
                status = '<span class="badge bg-success-subtle text-success">Available</span><div class="small mt-1">Waiting for the owner to finalize.</div>';
              } else if (requestStatus === "Unavailable") {
                status = '<span class="badge bg-danger-subtle text-danger">Unavailable</span><div class="small mt-1">The owner will request another schedule.</div>';
              }
              return [
                `<strong>${esc(u.name)}</strong>${me ? ' <span class="badge bg-pink">You</span>' : ""}`,
                editable
                  ? `<div class="d-flex flex-wrap gap-1">${days}</div>`
                  : esc(
                      request && requestStatus !== "Finalized"
                        ? formatScheduleDays(displayedSchedule.days)
                        : formatScheduleDays(s.days),
                    ),
                time,
                station,
                status,
              ];
            });
          const heading = editable
            ? '<h6 class="fw-bold mb-3">Staff Schedules <small class="text-muted fw-normal">(request staff confirmation before finalizing a schedule)</small></h6>'
            : "";
          return `<div class="ws-card">${heading}${tbl(["Staff", "Working days", "Shift", "Station", "Availability confirmation"], rows, "No staff accounts registered yet.", { className: "staff-schedule-table", mobileLabels: true })}</div>`;
        }

        window.toggleDay = function (i, d) {
          const s = getSched(registeredUsers[i]);
          s.draft.days = s.draft.days.includes(d)
            ? s.draft.days.filter((x) => x !== d)
            : DAYS.filter((x) => x === d || s.draft.days.includes(x));
          renderWs();
        };
        window.setSched = function (i, f, v) {
          if (!v) return;
          const s = getSched(registeredUsers[i]);
          s.draft[f] = v;
          renderWs();
        };
        function reloadSchedules() {
          return api("/api/schedules").then((data) => {
            const drafts = new Map(
              schedules
                .filter((schedule) => schedule.draft)
                .map((schedule) => [schedule.user, schedule.draft]),
            );
            schedules = data.schedules.map((schedule) => {
              const draft = drafts.get(schedule.user);
              return draft
                ? {
                    ...schedule,
                    draft: {
                      days: [...draft.days],
                      start: draft.start,
                      end: draft.end,
                    },
                  }
                : schedule;
            });
          });
        }
        window.requestSched = function (i) {
          const s = getSched(registeredUsers[i]);
          api(`/api/schedules/${encodeURIComponent(s.user)}`, {
            method: "PUT",
            body: {
              days: s.draft.days,
              start: s.draft.start,
              end: s.draft.end,
            },
          })
            .then(async (result) => {
              await reloadSchedules();
              showToast(
                result.unchanged
                  ? "Schedule unchanged"
                  : "Availability requested",
                result.unchanged
                  ? "This schedule is already confirmed."
                  : "The schedule will not take effect until staff confirms and you finalize it.",
                true,
              );
              renderWs();
            })
            .catch(fail);
        };
        window.finalizeSched = function (i) {
          const s = getSched(registeredUsers[i]);
          api(`/api/schedules/${encodeURIComponent(s.user)}/finalize`, {
            method: "POST",
            body: {},
          })
            .then(async () => {
              await reloadSchedules();
              showToast(
                "Schedule finalized",
                `${esc(s.user)}’s confirmed weekly schedule is now active.`,
                true,
              );
              renderWs();
            })
            .catch(fail);
        };
        window.respondSched = function (requestId, status) {
          api(`/api/schedules/requests/${Number(requestId)}/respond`, {
            method: "PUT",
            body: { status },
          })
            .then(async () => {
              await reloadSchedules();
              showToast(
                "Availability sent",
                `Your response was recorded as ${esc(status)}.`,
                true,
              );
              renderWs();
            })
            .catch(fail);
        }

        // ---- OWNER: staff tab ----
        function paneStaff() {
          const accounts = registeredUsers
            .map((user) => {
              const role = user.role === "Guest" ? "Customer" : user.role;
              const roleClass =
                user.role === "Owner"
                  ? "bg-danger-subtle text-danger"
                  : user.role === "Staff"
                    ? "bg-primary-subtle text-primary"
                    : "bg-success-subtle text-success";
              return `<tr>
                <td><strong>${esc(user.name)}</strong></td>
                <td>@${esc(user.username)}</td>
                <td><span class="badge ${roleClass}">${esc(role)}</span></td>
                <td><span class="badge ${user.active ? "bg-success-subtle text-success" : "bg-secondary-subtle text-secondary"}">${user.active ? "Active" : "Inactive"}</span></td>
              </tr>`;
            })
            .join("");
          return `${paneSchedules(true)}
            <div class="ws-card mt-3">
              <div class="d-flex justify-content-between align-items-center mb-2">
                <h6 class="fw-bold m-0">Registered Accounts</h6>
                <button class="btn btn-sm btn-pink" type="button" onclick="openAddAccountModal()"><i class="fa-solid fa-user-plus me-1"></i>Add Account</button>
              </div>
              <div class="table-responsive">
                <table class="table table-sm table-hover align-middle mb-0 tbl-compact">
                  <thead class="table-light"><tr><th>User</th><th>Username</th><th>Role</th><th>Account status</th></tr></thead>
                  <tbody>${accounts || '<tr><td colspan="4" class="text-center text-muted py-3">No accounts found.</td></tr>'}</tbody>
                </table>
              </div>
            </div>`;
        }

        // ---- OWNER: analytics ----
        function svcStats() {
          return servicesData
            .map((s) => ({
              title: s.title,
              cnt: bookings.filter(
                (b) =>
                  !isRejectedBooking(b) &&
                  bookingItems(b).some((i) => i.title === s.title),
              ).length,
              rev: bookings.reduce((sum, booking) => {
                if (booking.hasRefundProof) return sum;
                const items = bookingItems(booking);
                const bookingTotalPrice = items.reduce(
                  (itemSum, item) => itemSum + item.price,
                  0,
                );
                const serviceTotal = items
                  .filter((item) => item.title === s.title)
                  .reduce((itemSum, item) => itemSum + item.price, 0);
                return bookingTotalPrice
                  ? sum +
                      (Number(booking.collected || 0) *
                        serviceTotal) /
                        bookingTotalPrice
                  : sum;
              }, 0),
            }))
            .sort((a, b) => b.rev - a.rev || b.cnt - a.cnt);
        }

        function kpiStrip() {
          const td = today();
          const paymentTransactions = bookings.flatMap((booking) =>
            booking.sample || booking.hasRefundProof
              ? []
              : (booking.payments || []).map((payment) => ({
                  ...payment,
                  amount: Number(payment.amount) || 0,
                })),
          );
          const collectedOverall = paymentTransactions.reduce(
            (sum, payment) => sum + payment.amount,
            0,
          );
          const collectedToday = paymentTransactions
            .filter((payment) => String(payment.paidDate || "").slice(0, 10) === td)
            .reduce((sum, payment) => sum + payment.amount, 0);
          const top = [...svcStats()].sort((a, b) => b.cnt - a.cnt)[0];
          const avg = reviewsData.length
            ? (
                reviewsData.reduce((t, r) => t + r.rating, 0) /
                reviewsData.length
              ).toFixed(1) + "★"
            : "—";
          const card = (label, val, sub, ic) =>
            `<div class="col-6 col-lg-3"><div class="kpi h-100"><div class="d-flex justify-content-between"><small class="text-muted fw-semibold text-uppercase">${label}</small><i class="fa-solid ${ic} text-pink"></i></div><div class="fs-3 fw-bold lh-sm mt-1">${val}</div><small class="text-muted">${sub}</small></div></div>`;
          return `<div class="row g-3 mb-4">
                    ${card("Bookings today", bookings.filter((b) => (b.appointmentDate || b.date || td) === td).length, plural(bookings.filter((b) => b.status === "Pending").length, "pending", "pending"), "fa-calendar-check")}
                    ${card("Revenue today", peso(collectedToday), peso(collectedOverall) + " collected overall", "fa-coins")}
                    ${card("Most popular", top && top.cnt ? esc(top.title) : "—", top && top.cnt ? plural(top.cnt, "booking", "bookings") : "No bookings yet", "fa-star")}
                    ${card("Customer rating", avg, plural(reviewsData.length, "review", "reviews"), "fa-face-smile")}
                </div>`;
        }

        const addRevenueMonths = (date, amount) =>
          new Date(date.getFullYear(), date.getMonth() + amount, 1);
        const isActualRevenueBooking = (booking) =>
          !booking.sample &&
          !booking.hasRefundProof &&
          Array.isArray(booking.payments) &&
          booking.payments.length > 0;
        const isProjectedRevenueBooking = (booking) =>
          !booking.sample &&
          Number(booking.balance ?? booking.total) > 0 &&
          (booking.status === "Pending" || booking.status === "Accepted");
        const isRejectedBooking = (booking) =>
          booking.status === "Rejected" || booking.status === "Cancelled";
        const bookingDateKey = (booking) =>
          String(booking.date || "").slice(0, 10);
        const paidDateKey = (transaction) =>
          String(transaction.paidDate || "").slice(0, 10);
        const revenueAmount = (record) =>
          Number(record.amount ?? record.total) || 0;
        const projectedAmount = (booking) =>
          Number(booking.balance ?? booking.total) || 0;
        const sumRevenue = (records) =>
          records.reduce((sum, booking) => sum + revenueAmount(booking), 0);
        const validRevenueDate = (value) => {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
          const date = parseIsoDate(value);
          return !Number.isNaN(date.getTime()) && isoDate(date) === value;
        };
        const revenueAnalyticsData = () => {
          if (
            !validRevenueDate(revenueRangeStart) ||
            !validRevenueDate(revenueRangeEnd)
          ) {
            return { error: "Select a valid start and end date." };
          }
          if (revenueRangeStart > revenueRangeEnd) {
            return { error: "The start date must be on or before the end date." };
          }
          const paymentsByDate = new Map();
          bookings
            .filter(isActualRevenueBooking)
            .flatMap((booking) =>
              booking.payments.map((payment) => ({
                ...payment,
                amount: Number(payment.amount) || 0,
              })),
            )
            .filter(
              (payment) =>
                paidDateKey(payment) >= revenueRangeStart &&
                paidDateKey(payment) <= revenueRangeEnd,
            )
            .forEach((payment) => {
              const date = paidDateKey(payment);
              paymentsByDate.set(
                date,
                (paymentsByDate.get(date) || 0) + payment.amount,
              );
            });
          const labels = [];
          const amounts = [];
          const date = parseIsoDate(revenueRangeStart);
          const endDate = parseIsoDate(revenueRangeEnd);
          while (date <= endDate) {
            const dateKey = isoDate(date);
            labels.push(
              date.toLocaleDateString("en-PH", {
                month: "short",
                day: "numeric",
              }),
            );
            amounts.push(paymentsByDate.get(dateKey) || 0);
            date.setDate(date.getDate() + 1);
          }
          const total = amounts.reduce((sum, amount) => sum + amount, 0);
          return {
            labels,
            amounts,
            total,
            transactionCount: bookings
              .filter(isActualRevenueBooking)
              .flatMap((booking) => booking.payments)
              .filter(
                (payment) =>
                  paidDateKey(payment) >= revenueRangeStart &&
                  paidDateKey(payment) <= revenueRangeEnd,
              ).length,
          };
        };
        const renderRevenueAnalyticsChart = () => {
          const canvas = document.getElementById("revenueAnalyticsChart");
          if (!canvas) return;
          const analytics = revenueAnalyticsData();
          if (analytics.error) return;
          if (typeof window.Chart !== "function") {
            const notice = document.createElement("div");
            notice.className = "alert alert-danger small mb-0";
            notice.setAttribute("role", "alert");
            notice.textContent =
              "The analytics chart could not be loaded. Check your connection and refresh the page.";
            canvas.parentElement.replaceChildren(notice);
            return;
          }
          revenueAnalyticsChart = new window.Chart(canvas, {
            type: "bar",
            data: {
              labels: analytics.labels,
              datasets: [
                {
                  label: "Collected revenue",
                  data: analytics.amounts,
                  backgroundColor: "rgba(212, 96, 123, 0.68)",
                  borderColor: "#d4607b",
                  borderWidth: 1,
                  borderRadius: 5,
                },
              ],
            },
            options: {
              maintainAspectRatio: false,
              responsive: true,
              plugins: {
                legend: { display: false },
                tooltip: {
                  callbacks: {
                    label: (context) => `Collected: ${peso(context.parsed.y)}`,
                  },
                },
              },
              scales: {
                x: {
                  grid: { display: false },
                  ticks: { maxTicksLimit: 12 },
                },
                y: {
                  beginAtZero: true,
                  ticks: {
                    callback: (value) =>
                      `₱${Number(value).toLocaleString("en-PH")}`,
                  },
                },
              },
            },
          });
        };
        const renderRevenueAnalytics = () => {
          const analytics = revenueAnalyticsData();
          if (analytics.error) {
            return `
              <div class="ws-card mb-4">
                <h5 class="fw-bold mb-3">Revenue Analytics</h5>
                <div class="revenue-analytics-controls">
                  <label class="small fw-semibold">From
                    <input class="form-control form-control-sm" type="date" value="${esc(revenueRangeStart)}" onchange="setRevenueDateRange('start', this.value)" aria-label="Analytics start date">
                  </label>
                  <label class="small fw-semibold">To
                    <input class="form-control form-control-sm" type="date" value="${esc(revenueRangeEnd)}" onchange="setRevenueDateRange('end', this.value)" aria-label="Analytics end date">
                  </label>
                </div>
                <div class="alert alert-warning small mb-0" role="alert">${analytics.error}</div>
              </div>`;
          }
          return `
            <div class="ws-card mb-4">
              <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
                <div>
                  <h5 class="fw-bold mb-1">Revenue Analytics</h5>
                  <small class="text-muted">Collected payments by day for the selected date range.</small>
                </div>
                <div class="revenue-analytics-controls">
                  <label class="small fw-semibold">From
                    <input class="form-control form-control-sm" type="date" value="${esc(revenueRangeStart)}" onchange="setRevenueDateRange('start', this.value)" aria-label="Analytics start date">
                  </label>
                  <label class="small fw-semibold">To
                    <input class="form-control form-control-sm" type="date" value="${esc(revenueRangeEnd)}" onchange="setRevenueDateRange('end', this.value)" aria-label="Analytics end date">
                  </label>
                </div>
              </div>
              <div class="row g-3 mb-3">
                <div class="col-sm-6"><div class="revenue-breakdown-card"><small>Total collected</small><strong>${peso(analytics.total)}</strong></div></div>
                <div class="col-sm-6"><div class="revenue-breakdown-card"><small>Payment transactions</small><strong>${analytics.transactionCount}</strong></div></div>
              </div>
              <div class="revenue-analytics-chart">
                <canvas id="revenueAnalyticsChart" role="img" aria-label="Daily collected revenue chart"></canvas>
              </div>
            </div>`;
        };
        const recordsForMonth = (records, date, getDate) =>
          records.filter((booking) =>
            getDate(booking).startsWith(monthKey(date)),
          );
        const formatRevenueDate = (value, options = {}) =>
          parseIsoDate(value).toLocaleDateString("en-PH", {
            year: "numeric",
            month: options.short ? "short" : "long",
            day: "numeric",
          });
        const timeOfDayMinutes = (value) => {
          const match = String(value || "")
            .trim()
            .match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
          if (!match) return Number.POSITIVE_INFINITY;
          let hour = Number(match[1]);
          if (match[3]) {
            hour %= 12;
            if (match[3].toUpperCase() === "PM") hour += 12;
          }
          return hour * 60 + Number(match[2]);
        };
        const loadRevenueBookings = async () => {
          const requestVersion = ++revenueRequestVersion;
          revenueDataStatus = "loading";
          revenueDataError = "";
          renderWs();
          try {
            const result = await api("/api/bookings");
            if (requestVersion !== revenueRequestVersion) return;
            bookings = result.bookings;
            revenueDataStatus = "ready";
            refreshWs();
          } catch (error) {
            if (requestVersion !== revenueRequestVersion) return;
            revenueDataStatus = "error";
            revenueDataError =
              error && error.message
                ? error.message
                : "Revenue data could not be loaded.";
            renderWs();
          }
        };
        const renderRevenueCalendar = () => {
          const paidBookings = bookings
            .filter(isActualRevenueBooking)
            .flatMap((booking) =>
              booking.payments.map((payment) => ({
                ...payment,
                booking,
                amount: Number(payment.amount) || 0,
              })),
            );
          const projectedBookings = bookings
            .filter(isProjectedRevenueBooking)
            .map((booking) => ({
              ...booking,
              amount: projectedAmount(booking),
            }));
          const currentMonth = monthStart(new Date());
          const previousMonth = addRevenueMonths(currentMonth, -1);
          const currentMonthKey = monthKey(currentMonth);
          const previousMonthKey = monthKey(previousMonth);
          const todayKey = today();
          const currentDay = new Date().getDate();
          const previousMonthComparableDay = Math.min(
            currentDay,
            new Date(
              previousMonth.getFullYear(),
              previousMonth.getMonth() + 1,
              0,
            ).getDate(),
          );
          const previousMonthToDateKey = isoDate(
            new Date(
              previousMonth.getFullYear(),
              previousMonth.getMonth(),
              previousMonthComparableDay,
            ),
          );
          const actualThroughToday = paidBookings.filter(
            (booking) =>
              paidDateKey(booking) >= currentMonthKey &&
              paidDateKey(booking) <= todayKey,
          );
          const currentMonthRevenue = sumRevenue(actualThroughToday);
          const previousMonthRevenue = sumRevenue(
            recordsForMonth(paidBookings, previousMonth, paidDateKey),
          );
          const previousMonthToDateRevenue = sumRevenue(
            paidBookings.filter(
              (booking) =>
                paidDateKey(booking) >= previousMonthKey &&
                paidDateKey(booking) <= previousMonthToDateKey,
            ),
          );
          let comparison;
          if (previousMonthToDateRevenue === 0) {
            comparison =
              currentMonthRevenue === 0
                ? {
                    icon: "fa-minus",
                    className: "text-muted",
                    label: "No prior-month revenue",
                  }
                : {
                    icon: "fa-arrow-trend-up",
                    className: "text-success",
                    label: "New revenue",
                  };
          } else {
            const change =
              ((currentMonthRevenue - previousMonthToDateRevenue) /
                previousMonthToDateRevenue) *
              100;
            comparison =
              change > 0
                ? {
                    icon: "fa-arrow-trend-up",
                    className: "text-success",
                    label: `${change.toFixed(1)}% increase`,
                  }
                : change < 0
                  ? {
                      icon: "fa-arrow-trend-down",
                      className: "text-danger",
                      label: `${Math.abs(change).toFixed(1)}% decrease`,
                    }
                  : {
                      icon: "fa-minus",
                      className: "text-muted",
                      label: "No change",
                    };
          }
          const summaryCards = `
            <div class="row g-3 mb-3 revenue-summary-cards">
              <div class="col-md-4"><div class="kpi h-100">
                <small class="text-muted fw-semibold text-uppercase">Last month's total revenue</small>
                <div class="revenue-month-label">${previousMonth.toLocaleDateString("en-PH", { month: "long", year: "numeric" })}</div>
                <div class="fw-bold revenue-number">${peso(previousMonthRevenue)}</div>
                <small class="text-muted">Collected payments</small>
              </div></div>
              <div class="col-md-4"><div class="kpi h-100">
                <small class="text-muted fw-semibold text-uppercase">Current month to date</small>
                <div class="revenue-month-label">${currentMonth.toLocaleDateString("en-PH", { month: "long", year: "numeric" })}</div>
                <div class="fw-bold revenue-number">${peso(currentMonthRevenue)}</div>
                <small class="text-muted">Collected through ${formatRevenueDate(todayKey)}</small>
              </div></div>
              <div class="col-md-4"><div class="kpi h-100">
                <small class="text-muted fw-semibold text-uppercase">Month-over-month (MTD)</small>
                <div class="revenue-month-label">${currentMonth.toLocaleDateString("en-PH", { month: "long" })} vs ${previousMonth.toLocaleDateString("en-PH", { month: "long" })} through day ${previousMonthComparableDay}</div>
                <div class="fw-bold revenue-change-value ${comparison.className}"><i class="fa-solid ${comparison.icon} me-1"></i>${comparison.label}</div>
                <small class="text-muted">${peso(currentMonthRevenue)} current MTD · ${peso(previousMonthToDateRevenue)} previous MTD</small>
              </div></div>
            </div>`;
          const selectedMonthKey = monthKey(revenueMonthDate);
          const monthPaidBookings = recordsForMonth(
            paidBookings,
            revenueMonthDate,
            paidDateKey,
          );
          const monthProjectedBookings = recordsForMonth(
            projectedBookings,
            revenueMonthDate,
            bookingDateKey,
          );
          const monthPendingBookings = bookings.filter(
            (booking) =>
              !booking.sample &&
              booking.status === "Pending" &&
              bookingDateKey(booking).startsWith(selectedMonthKey),
          );
          const monthRejectedBookings = bookings.filter(
            (booking) =>
              !booking.sample &&
              isRejectedBooking(booking) &&
              bookingDateKey(booking).startsWith(selectedMonthKey),
          );
          const actualByDate = new Map();
          const projectedByDate = new Map();
          const addToDate = (map, date, booking) => {
            if (!date) return;
            const entry = map.get(date) || { amount: 0, count: 0 };
            entry.amount += revenueAmount(booking);
            entry.count += 1;
            map.set(date, entry);
          };
          monthPaidBookings.forEach((booking) =>
            addToDate(actualByDate, paidDateKey(booking), booking),
          );
          monthProjectedBookings.forEach((booking) =>
            addToDate(projectedByDate, bookingDateKey(booking), booking),
          );
          const maxDailyRevenue = Math.max(
            0,
            ...Array.from(actualByDate.values(), (entry) => entry.amount),
          );
          const firstDay = monthStart(revenueMonthDate);
          const daysInMonth = new Date(
            firstDay.getFullYear(),
            firstDay.getMonth() + 1,
            0,
          ).getDate();
          const leadingDays = firstDay.getDay();
          const calendarCells = [];
          for (let blank = 0; blank < leadingDays; blank += 1) {
            calendarCells.push('<div class="revenue-calendar-spacer" aria-hidden="true"></div>');
          }
          for (let day = 1; day <= daysInMonth; day += 1) {
            const date = new Date(
              firstDay.getFullYear(),
              firstDay.getMonth(),
              day,
            );
            const dateKey = isoDate(date);
            const actual = actualByDate.get(dateKey) || {
              amount: 0,
              count: 0,
            };
            const projected = projectedByDate.get(dateKey) || {
              amount: 0,
              count: 0,
            };
            const intensity = maxDailyRevenue
              ? actual.amount / maxDailyRevenue
              : 0;
            const heatClass =
              intensity >= 0.75
                ? "revenue-heat-high"
                : intensity >= 0.4
                  ? "revenue-heat-medium"
                  : intensity > 0
                    ? "revenue-heat-low"
                    : "";
            const amountHtml =
              revenueFilter === "paid"
                ? `<span class="revenue-day-actual ${actual.count ? "" : "text-muted"}">${actual.count ? peso(actual.amount) : "&mdash;"}</span>`
                : actual.count || projected.count
                  ? `${actual.count ? `<span class="revenue-day-actual">${peso(actual.amount)}</span>` : ""}${projected.count ? `<span class="revenue-day-projected">${peso(projected.amount)}</span>` : ""}`
                  : '<span class="revenue-day-actual text-muted">&mdash;</span>';
            calendarCells.push(`
              <button type="button" class="revenue-day ${heatClass} ${dateKey === todayKey ? "is-today" : ""} ${dateKey === revenueSelectedDate ? "is-selected" : ""}"
                onclick="selectRevenueDate('${dateKey}')"
                aria-label="${formatRevenueDate(dateKey)} revenue: ${peso(actual.amount)}${revenueFilter === "all" ? `, projected ${peso(projected.amount)}` : ""}">
                <span class="revenue-day-number">${day}</span>
                <span class="revenue-day-values">${amountHtml}</span>
              </button>`);
          }
          while (calendarCells.length % 7) {
            calendarCells.push('<div class="revenue-calendar-spacer" aria-hidden="true"></div>');
          }
          const details = [];
          monthPaidBookings
            .filter((payment) => paidDateKey(payment) === revenueSelectedDate)
            .forEach((payment) =>
              details.push({
                booking: payment.booking,
                amount: revenueAmount(payment),
                time: payment.paidAt || payment.booking.time,
                label: `${payment.booking.status} · verified payment · ${payment.method}`,
                kind: "actual",
              }),
            );
          if (revenueFilter === "all") {
            monthProjectedBookings
              .filter(
                (booking) => bookingDateKey(booking) === revenueSelectedDate,
              )
              .forEach((booking) =>
                details.push({
                  booking,
                  amount: revenueAmount(booking),
                  time: booking.time,
                  label:
                    booking.status === "Pending"
                      ? "Pending · projected"
                      : "Accepted · awaiting payment",
                  kind: "projected",
                }),
              );
            monthRejectedBookings
              .filter(
                (booking) => bookingDateKey(booking) === revenueSelectedDate,
              )
              .forEach((booking) =>
                details.push({
                  booking,
                  amount: 0,
                  time: booking.time,
                  label: booking.status,
                  kind: "cancelled",
                }),
              );
          }
          details.sort(
            (first, second) =>
              timeOfDayMinutes(first.time) - timeOfDayMinutes(second.time),
          );
          const selectedActual = details
            .filter((item) => item.kind === "actual")
            .reduce((sum, item) => sum + item.amount, 0);
          const selectedProjected = details
            .filter((item) => item.kind === "projected")
            .reduce((sum, item) => sum + item.amount, 0);
          const transactionRows = details.length
            ? details
                .map(({ booking, amount, time, label, kind }) => `
                  <div class="revenue-transaction">
                    <div class="revenue-transaction-main">
                      <strong>${esc(booking.customer)}</strong>
                      <span>${esc(booking.service)}${booking.addons && booking.addons.length ? ` + ${esc(booking.addons.join(", "))}` : ""}</span>
                      <small class="text-muted">${esc(time || "Time unavailable")}</small>
                    </div>
                    <div class="revenue-transaction-total">
                      <strong class="${kind === "actual" ? "text-success" : kind === "projected" ? "text-warning-emphasis" : "text-muted"}">${peso(amount)}</strong>
                      <span class="badge ${kind === "actual" ? "bg-success-subtle text-success" : kind === "projected" ? "bg-warning-subtle text-warning-emphasis" : "bg-secondary-subtle text-secondary"}">${esc(label)}</span>
                    </div>
                  </div>`)
                .join("")
            : '<div class="revenue-empty-state">No transactions recorded for this date.</div>';
          const currentMonthIsSelected =
            selectedMonthKey === monthKey(currentMonth);
          const elapsedDays = currentMonthIsSelected
            ? new Date().getDate()
            : revenueMonthDate < currentMonth
              ? daysInMonth
              : 0;
          const monthlyCollected = sumRevenue(monthPaidBookings);
          const hasMonthlyRevenue = monthlyCollected > 0;
          const averageDailyRevenue = elapsedDays
            ? monthlyCollected / elapsedDays
            : 0;
          const highestEntry = Array.from(actualByDate.entries()).sort(
            (first, second) => second[1].amount - first[1].amount,
          )[0];
          const highestDateLabel = hasMonthlyRevenue
            ? highestEntry
              ? formatRevenueDate(highestEntry[0], { short: true })
              : "—"
            : "No revenue yet";
          const averageRevenueLabel = hasMonthlyRevenue
            ? elapsedDays
              ? peso(averageDailyRevenue)
              : "—"
            : "No revenue yet";
          const loadingNotice =
            revenueDataStatus === "loading"
              ? '<div class="alert alert-info py-2 small" role="status"><span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Refreshing booking and payment records…</div>'
              : revenueDataStatus === "error"
                ? `<div class="alert alert-danger py-2 small" role="alert">Revenue data could not be refreshed: ${esc(revenueDataError)}${bookings.length ? " Showing the last loaded records." : ""}</div>`
                : "";
          const projectedSummary =
            revenueFilter === "all"
              ? `<div class="col-6 col-lg-3"><div class="revenue-breakdown-card"><small>Projected revenue</small><strong>${peso(sumRevenue(monthProjectedBookings))}</strong><span>${plural(monthProjectedBookings.length, "unpaid booking", "unpaid bookings")}</span></div></div>`
              : "";
          return `
            ${summaryCards}
            <div class="ws-card mb-4 revenue-calendar-card">
              <div class="d-flex align-items-center gap-2 mb-3">
                <h5 class="fw-bold mb-0">Revenue Calendar</h5>
                <span class="text-muted" title="Collected revenue includes verified payment amounts grouped by payment date. Unverified receipts and remaining balances are projected separately." aria-label="Revenue calculation information"><i class="fa-solid fa-circle-info"></i></span>
              </div>
              ${loadingNotice}
              <div class="revenue-calendar-controls">
                <label class="revenue-view-control small fw-semibold">
                  <span>View</span>
                  <select class="form-select form-select-sm revenue-filter" value="${revenueFilter}" onchange="setRevenueFilter(this.value)" aria-label="Revenue view">
                    <option value="paid" ${revenueFilter === "paid" ? "selected" : ""}>Completed / Paid</option>
                    <option value="all" ${revenueFilter === "all" ? "selected" : ""}>All / Projected</option>
                  </select>
                </label>
                <button class="btn btn-sm btn-outline-secondary revenue-previous" type="button" onclick="shiftRevenueMonth(-1)" aria-label="Previous month"><i class="fa-solid fa-chevron-left"></i><span class="ms-1">Previous</span></button>
                <input class="form-control form-control-sm revenue-month-input" type="month" value="${selectedMonthKey}" onchange="setRevenueMonth(this.value)" aria-label="Select month and year">
                <button class="btn btn-sm btn-outline-secondary revenue-next" type="button" onclick="shiftRevenueMonth(1)" aria-label="Next month"><span class="me-1">Next</span><i class="fa-solid fa-chevron-right"></i></button>
                <button class="btn btn-sm btn-pink revenue-current" type="button" onclick="goToRevenueToday()">This month</button>
              </div>
              <div class="revenue-calendar-weekdays" aria-hidden="true">
                ${["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day) => `<span>${day}</span>`).join("")}
              </div>
              <div class="revenue-calendar-grid">${calendarCells.join("")}</div>
              <div class="d-flex flex-wrap gap-3 small text-muted mt-3">
                <span><i class="fa-solid fa-circle text-success me-1"></i>Collected</span>
                ${revenueFilter === "all" ? '<span><i class="fa-solid fa-circle text-warning me-1"></i>Projected (not collected)</span>' : ""}
                <span><i class="fa-solid fa-square text-pink me-1"></i>Today</span>
              </div>
            </div>
            <div class="row g-4 mb-4">
              <div class="col-lg-7">
                <div class="ws-card h-100">
                  <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-2">
                    <div><h5 class="fw-bold mb-1">Daily Revenue Details</h5><div class="small text-muted">${formatRevenueDate(revenueSelectedDate)}</div></div>
                    <span class="badge bg-success-subtle text-success rounded-pill">${plural(details.filter((item) => item.kind === "actual").length, "payment transaction", "payment transactions")}</span>
                  </div>
                  <div class="revenue-detail-totals">
                    <div><small>Collected</small><strong>${peso(selectedActual)}</strong></div>
                    ${revenueFilter === "all" ? `<div><small>Projected</small><strong>${peso(selectedProjected)}</strong></div>` : ""}
                  </div>
                  <div class="revenue-transactions ${details.length ? "" : "is-empty"}">${transactionRows}</div>
                </div>
              </div>
              <div class="col-lg-5">
                <div class="ws-card h-100">
                  <h5 class="fw-bold mb-3">${revenueMonthDate.toLocaleDateString("en-PH", { month: "long", year: "numeric" })} Breakdown</h5>
                  <div class="row g-2">
                    <div class="col-6"><div class="revenue-breakdown-card"><small>Total collected</small><strong>${peso(monthlyCollected)}</strong></div></div>
                    <div class="col-6"><div class="revenue-breakdown-card"><small>Highest earning date</small><strong class="${hasMonthlyRevenue ? "" : "text-muted revenue-no-data"}">${highestDateLabel}</strong>${highestEntry ? `<span>${peso(highestEntry[1].amount)}</span>` : ""}</div></div>
                    <div class="col-6"><div class="revenue-breakdown-card"><small>Average per day</small><strong class="${hasMonthlyRevenue ? "" : "text-muted revenue-no-data"}">${averageRevenueLabel}</strong></div></div>
                    <div class="col-6"><div class="revenue-breakdown-card"><small>Completed bookings</small><strong>${new Set(monthPaidBookings.filter((payment) => payment.booking.paid).map((payment) => payment.booking.id)).size}</strong></div></div>
                    <div class="col-6"><div class="revenue-breakdown-card"><small>Pending</small><strong>${monthPendingBookings.length}</strong></div></div>
                    <div class="col-6"><div class="revenue-breakdown-card"><small>Rejected / cancelled</small><strong>${monthRejectedBookings.length}</strong></div></div>
                    ${projectedSummary}
                  </div>
                </div>
              </div>
            </div>`;
        };

        window.shiftRevenueMonth = function (amount) {
          revenueMonthDate = addRevenueMonths(revenueMonthDate, amount);
          revenueSelectedDate = isoDate(revenueMonthDate);
          loadRevenueBookings();
        };
        window.setRevenueMonth = function (value) {
          if (!/^\d{4}-\d{2}$/.test(value)) return;
          const [year, month] = value.split("-").map(Number);
          if (month < 1 || month > 12) return;
          revenueMonthDate = new Date(year, month - 1, 1);
          revenueSelectedDate = isoDate(revenueMonthDate);
          loadRevenueBookings();
        };
        window.goToRevenueToday = function () {
          revenueMonthDate = monthStart(new Date());
          revenueSelectedDate = today();
          loadRevenueBookings();
        };
        window.selectRevenueDate = function (value) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return;
          const date = parseIsoDate(value);
          if (monthKey(date) !== monthKey(revenueMonthDate)) return;
          revenueSelectedDate = value;
          renderWs();
        };
        window.setRevenueFilter = function (value) {
          if (value !== "paid" && value !== "all") return;
          revenueFilter = value;
          renderWs();
        };
        window.setRevenueDateRange = function (boundary, value) {
          if (boundary !== "start" && boundary !== "end") return;
          if (value && !validRevenueDate(value)) return;
          if (boundary === "start") revenueRangeStart = value;
          else revenueRangeEnd = value;
          renderWs();
        };

        function paneReports() {
          return `${renderRevenueAnalytics()}${renderRevenueCalendar()}`;
        }

        // ---- OWNER: settings ----
        const activityActionLabels = {
          sign_in: "Signed in",
          sign_out: "Signed out",
          account_created: "Account created",
          account_updated: "Account updated",
          account_deleted: "Account deleted",
          schedule_created: "Schedule created",
          schedule_updated: "Schedule updated",
        };
        const activityRoleClass = (role) =>
          role === "Owner"
            ? "bg-danger-subtle text-danger"
            : role === "Staff"
              ? "bg-primary-subtle text-primary"
              : "bg-success-subtle text-success";
        function renderActivityLogResults() {
          const totalPages = Math.max(
            1,
            Math.ceil(activityLogTotal / ACTIVITY_LOG_PAGE_SIZE),
          );
          let results;
          if (activityLogStatus === "loading") {
            results =
              '<div class="activity-log-message text-muted"><span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Loading activity…</div>';
          } else if (activityLogStatus === "error") {
            results = `<div class="alert alert-danger mb-0" role="alert">${esc(activityLogError)}</div>`;
          } else if (!activityLogItems.length) {
            results =
              '<div class="activity-log-message text-muted">No activity records found.</div>';
          } else {
            const rows = activityLogItems
              .map((item) => {
                const role = item.role === "Guest" ? "Customer" : item.role;
                const detail =
                  item.action === "account_created" ||
                  item.action === "account_updated" ||
                  item.action === "account_deleted" ||
                  item.action === "schedule_created" ||
                  item.action === "schedule_updated"
                    ? `<small class="d-block text-muted">${esc(item.description)}</small>`
                    : "";
                return `<tr>
                  <td><strong>${esc(item.fullName)}</strong><small class="d-block text-muted">@${esc(item.username)}</small></td>
                  <td><span class="badge ${activityRoleClass(item.role)}">${role}</span></td>
                  <td><strong>${esc(activityActionLabels[item.action] || item.action)}</strong>${detail}</td>
                  <td><time>${esc(item.timestamp)}</time><small class="d-block text-muted">${esc(activityLogTimeZone)}</small></td>
                </tr>`;
              })
              .join("");
            results = `<div class="table-responsive">
              <table class="table table-sm table-hover align-middle mb-0 activity-log-table">
                <thead class="table-light"><tr><th>User</th><th>Role</th><th>Action</th><th>Timestamp</th></tr></thead>
                <tbody>${rows}</tbody>
              </table>
            </div>`;
          }
          return `${results}
            <div class="activity-log-pagination">
              <small class="text-muted">Page ${activityLogPage} of ${totalPages} · ${activityLogTotal} records</small>
              <div class="d-flex gap-2">
                <button class="btn btn-sm btn-outline-secondary" type="button" onclick="pageActivityLog(-1)" ${activityLogPage <= 1 ? "disabled" : ""}>Previous</button>
                <button class="btn btn-sm btn-outline-secondary" type="button" onclick="pageActivityLog(1)" ${activityLogPage >= totalPages ? "disabled" : ""}>Next</button>
              </div>
            </div>`;
        }

        function renderUserLogPanel() {
          return `<div class="ws-card">
            <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
              <div><h6 class="fw-bold mb-1">User Log</h6><small class="text-muted">Newest activities first; timestamps use the salon time zone.</small></div>
              <button class="btn btn-sm btn-outline-secondary" type="button" onclick="refreshActivityLog()"><i class="fa-solid fa-rotate me-1"></i>Refresh</button>
            </div>
            <div class="activity-log-toolbar">
              <label class="small fw-semibold">Search user
                <input class="form-control form-control-sm" type="search" value="${esc(activityLogSearch)}" placeholder="Name or @username" oninput="searchActivityLog(this.value)">
              </label>
              <label class="small fw-semibold">Role
                <select class="form-select form-select-sm" onchange="filterActivityRole(this.value)">
                  <option value="all" ${activityLogRole === "all" ? "selected" : ""}>All roles</option>
                  <option value="Owner" ${activityLogRole === "Owner" ? "selected" : ""}>Owner</option>
                  <option value="Staff" ${activityLogRole === "Staff" ? "selected" : ""}>Staff</option>
                  <option value="Guest" ${activityLogRole === "Guest" ? "selected" : ""}>Customer</option>
                </select>
              </label>
              <label class="small fw-semibold">Activity
                <select class="form-select form-select-sm" onchange="filterActivityAction(this.value)">
                  <option value="all" ${activityLogAction === "all" ? "selected" : ""}>All Activities</option>
                  <option value="sign_in" ${activityLogAction === "sign_in" ? "selected" : ""}>Sign In</option>
                  <option value="sign_out" ${activityLogAction === "sign_out" ? "selected" : ""}>Sign Out</option>
                  <option value="account_changes" ${activityLogAction === "account_changes" ? "selected" : ""}>Account Changes</option>
                  <option value="schedule_changes" ${activityLogAction === "schedule_changes" ? "selected" : ""}>Schedule Changes</option>
                </select>
              </label>
            </div>
            <div id="activityLogResults" aria-live="polite">${renderActivityLogResults()}</div>
          </div>`;
        }

        async function loadActivityLog() {
          if (wsTab !== "settings" || settingsTab !== "activity") return;
          const requestId = ++activityLogRequestId;
          activityLogStatus = "loading";
          activityLogError = "";
          const results = document.getElementById("activityLogResults");
          if (results) results.innerHTML = renderActivityLogResults();
          const params = new URLSearchParams({
            page: String(activityLogPage),
            search: activityLogSearch.trim(),
            role: activityLogRole,
            action: activityLogAction,
          });
          try {
            const data = await api(`/api/activity-log?${params.toString()}`);
            if (requestId !== activityLogRequestId) return;
            activityLogItems = data.activities;
            activityLogTotal = data.total;
            activityLogPage = data.page;
            activityLogTimeZone = data.timeZone;
            activityLogStatus = "ready";
          } catch (error) {
            if (requestId !== activityLogRequestId) return;
            activityLogStatus = "error";
            activityLogItems = [];
            activityLogTotal = 0;
            activityLogPage = 1;
            activityLogError =
              error && error.message
                ? error.message
                : "The activity log could not be loaded.";
          }
          const target = document.getElementById("activityLogResults");
          if (target) target.innerHTML = renderActivityLogResults();
        }

        window.setSettingsTab = function (tab) {
          if (tab !== "salon" && tab !== "activity") return;
          settingsTab = tab;
          if (activityLogSearchTimer) clearTimeout(activityLogSearchTimer);
          renderWs();
          if (tab === "activity") loadActivityLog();
          else activityLogRequestId += 1;
        };
        window.searchActivityLog = function (value) {
          activityLogSearch = value;
          activityLogPage = 1;
          if (activityLogSearchTimer) clearTimeout(activityLogSearchTimer);
          activityLogSearchTimer = setTimeout(loadActivityLog, 300);
        };
        window.filterActivityRole = function (value) {
          if (!["all", "Owner", "Staff", "Guest"].includes(value)) return;
          activityLogRole = value;
          activityLogPage = 1;
          loadActivityLog();
        };
        window.filterActivityAction = function (value) {
          if (
            ![
              "all",
              "sign_in",
              "sign_out",
              "account_changes",
              "schedule_changes",
            ].includes(value)
          ) {
            return;
          }
          activityLogAction = value;
          activityLogPage = 1;
          loadActivityLog();
        };
        window.pageActivityLog = function (amount) {
          const pageCount = Math.max(
            1,
            Math.ceil(activityLogTotal / ACTIVITY_LOG_PAGE_SIZE),
          );
          const nextPage = activityLogPage + Number(amount);
          if (nextPage < 1 || nextPage > pageCount) return;
          activityLogPage = nextPage;
          loadActivityLog();
        };
        window.refreshActivityLog = loadActivityLog;

        let couponManagementOffers = [];

        async function loadCouponManager() {
          const list = $("#couponOfferList");
          if (!list.length) return;
          list.html('<div class="small text-muted">Loading offers...</div>');
          try {
            const data = await api("/api/coupons/manage");
            if (!document.getElementById("couponOfferList")) return;
            couponManagementOffers = Array.isArray(data.offers)
              ? data.offers
              : [];
            list.html(
              couponManagementOffers.length
                ? couponManagementOffers
                    .map(
                      (offer) => `
                        <article class="coupon-offer-admin-row">
                          <div class="coupon-offer-admin-copy">
                            <div class="d-flex align-items-center flex-wrap gap-2">
                              <strong>${esc(offer.title)}</strong>
                              <span class="badge ${offer.active ? "bg-success-subtle text-success-emphasis" : "bg-secondary-subtle text-secondary-emphasis"}">${offer.active ? "Active" : "Inactive"}</span>
                            </div>
                            <div class="small text-muted mt-1">${esc(offer.code)} · ${Number(offer.discountPercent).toFixed(2).replace(/\.00$/, "")}% off</div>
                            ${offer.description ? `<p class="small text-muted mb-0 mt-1">${esc(offer.description)}</p>` : ""}
                          </div>
                          <div class="coupon-offer-admin-actions">
                            <button class="btn btn-sm btn-outline-dark" type="button" onclick="editCouponOffer(${Number(offer.id)})">Edit</button>
                            <button class="btn btn-sm ${offer.active ? "btn-outline-secondary" : "btn-outline-success"}" type="button" onclick="toggleCouponOffer(${Number(offer.id)})">${offer.active ? "Deactivate" : "Activate"}</button>
                          </div>
                        </article>`,
                    )
                    .join("")
                : '<div class="small text-muted">No offers have been created yet.</div>',
            );
          } catch (error) {
            if (document.getElementById("couponOfferList")) {
              list.html(
                '<div class="small text-danger">Offers could not be loaded. Please try again.</div>',
              );
            }
            fail(error);
          }
        }

        window.resetCouponOfferForm = function () {
          const form = document.getElementById("couponOfferForm");
          if (!form) return;
          form.reset();
          $("#couponOfferId").val("");
          $("#couponOfferActive").prop("checked", true);
          $("#saveCouponOfferButton").text("Create offer");
          $("#cancelCouponOfferButton").addClass("d-none");
        };

        window.editCouponOffer = function (id) {
          const offer = couponManagementOffers.find(
            (item) => Number(item.id) === Number(id),
          );
          if (!offer) return;
          $("#couponOfferId").val(String(offer.id));
          $("#couponOfferTitle").val(offer.title);
          $("#couponOfferCode").val(offer.code);
          $("#couponOfferPercent").val(String(offer.discountPercent));
          $("#couponOfferDescription").val(offer.description || "");
          $("#couponOfferActive").prop("checked", Boolean(offer.active));
          $("#saveCouponOfferButton").text("Save offer");
          $("#cancelCouponOfferButton").removeClass("d-none");
          document
            .getElementById("couponOfferForm")
            ?.scrollIntoView({ behavior: "smooth", block: "center" });
        };

        window.saveCouponOffer = function (event) {
          event.preventDefault();
          const id = Number($("#couponOfferId").val()) || 0;
          const offer = {
            title: $("#couponOfferTitle").val(),
            code: $("#couponOfferCode").val(),
            discountPercent: Number($("#couponOfferPercent").val()),
            description: $("#couponOfferDescription").val(),
            active: $("#couponOfferActive").is(":checked"),
          };
          api(id ? `/api/coupons/${id}` : "/api/coupons", {
            method: id ? "PATCH" : "POST",
            body: offer,
          })
            .then(() => {
              window.resetCouponOfferForm();
              loadCouponManager();
              showToast(
                id ? "Offer updated" : "Offer created",
                "Customers can use active offers during booking.",
                true,
              );
            })
            .catch(fail);
        };

        window.toggleCouponOffer = function (id) {
          const existing = couponManagementOffers.find(
            (item) => Number(item.id) === Number(id),
          );
          if (!existing) return;
          api(`/api/coupons/${Number(existing.id)}`, {
            method: "PATCH",
            body: {
              title: existing.title,
              code: existing.code,
              description: existing.description || "",
              discountPercent: Number(existing.discountPercent),
              active: !existing.active,
            },
          })
            .then(() => loadCouponManager())
            .catch(fail);
        };

        function paneSettings() {
          const hasSample = bookings.some((b) => b.sample);
          const salonSettings = `<div class="row g-3">
            <div class="col-lg-6"><form class="ws-card h-100" onsubmit="savePromo(event)">
              <h6 class="fw-bold mb-3">Customer Offer Banner</h6>
              <input class="form-control mb-2" id="setPromoTitle" value="${esc($("#promoTitle").text())}" required>
              <textarea class="form-control mb-3" id="setPromoDesc" rows="2" required>${esc($("#promoDesc").text())}</textarea>
              <button class="btn btn-pink btn-sm" type="submit">Update offer</button>
            </form></div>
            <div class="col-lg-6"><form class="ws-card h-100" onsubmit="savePaymentDetails(event)">
              <h6 class="fw-bold mb-2">Customer Payment Details</h6>
              <p class="small text-muted">Set the GCash account shown in checkout and instructions for customers using GCash, Maya, or bank transfer.</p>
              <label class="form-label small fw-semibold" for="setGcashMobileNumber">GCash mobile number</label>
              <input class="form-control mb-2" id="setGcashMobileNumber" type="tel" maxlength="30" value="${esc(salonPaymentSettings.gcashMobileNumber)}" placeholder="09364755589" required>
              <label class="form-label small fw-semibold" for="setGcashAccountName">GCash account name</label>
              <input class="form-control mb-2" id="setGcashAccountName" maxlength="120" value="${esc(salonPaymentSettings.gcashAccountName)}" required>
              <label class="form-label small fw-semibold" for="setPaymentInstructions">Payment instructions</label>
              <textarea class="form-control mb-3" id="setPaymentInstructions" rows="4" maxlength="1000" required>${esc(salonPaymentSettings.instructions)}</textarea>
              <button class="btn btn-pink btn-sm" type="submit">Save payment settings</button>
            </form></div>
            ${isOwner() ? `<div class="col-12"><section class="ws-card" aria-labelledby="couponManagementHeading">
              <div class="d-flex justify-content-between align-items-start flex-wrap gap-2 mb-3">
                <div>
                  <h6 class="fw-bold mb-1" id="couponManagementHeading">Offers and coupons</h6>
                  <p class="small text-muted mb-0">Create active booking offers and configure each discount. A customer account can redeem only one coupon ever.</p>
                </div>
                <button class="btn btn-outline-pink btn-sm" type="button" onclick="resetCouponOfferForm()">New offer</button>
              </div>
              <form id="couponOfferForm" class="row g-2 mb-3" onsubmit="saveCouponOffer(event)">
                <input type="hidden" id="couponOfferId">
                <div class="col-md-4">
                  <label for="couponOfferTitle" class="form-label small fw-semibold">Offer name</label>
                  <input class="form-control" id="couponOfferTitle" maxlength="120" required>
                </div>
                <div class="col-md-3">
                  <label for="couponOfferCode" class="form-label small fw-semibold">Coupon code</label>
                  <input class="form-control text-uppercase" id="couponOfferCode" maxlength="40" pattern="[A-Za-z0-9][A-Za-z0-9_-]{1,39}" required>
                </div>
                <div class="col-md-2">
                  <label for="couponOfferPercent" class="form-label small fw-semibold">Discount (%)</label>
                  <input class="form-control" id="couponOfferPercent" type="number" min="0.01" max="99.99" step="0.01" required>
                </div>
                <div class="col-md-3 d-flex align-items-end">
                  <div class="form-check mb-2">
                    <input class="form-check-input" id="couponOfferActive" type="checkbox" checked>
                    <label class="form-check-label fw-semibold" for="couponOfferActive">Active for customers</label>
                  </div>
                </div>
                <div class="col-12">
                  <label for="couponOfferDescription" class="form-label small fw-semibold">Description</label>
                  <textarea class="form-control" id="couponOfferDescription" rows="2" maxlength="500"></textarea>
                </div>
                <div class="col-12 d-flex gap-2">
                  <button class="btn btn-pink btn-sm" id="saveCouponOfferButton" type="submit">Create offer</button>
                  <button class="btn btn-outline-secondary btn-sm d-none" id="cancelCouponOfferButton" type="button" onclick="resetCouponOfferForm()">Cancel edit</button>
                </div>
              </form>
              <div id="couponOfferList" class="coupon-offer-admin-list" aria-live="polite">
                <div class="small text-muted">Loading offers...</div>
              </div>
            </section></div>` : ""}
            <div class="col-12"><div class="ws-card h-100">
              <h6 class="fw-bold mb-2">Demo Data</h6>
              <p class="small text-muted">Adds tagged sample bookings for dashboard previews. Sample records are excluded from revenue reporting.</p>
              <button class="btn btn-sm ${hasSample ? "btn-outline-danger" : "btn-outline-dark"}" onclick="toggleSample()">${hasSample ? "Remove sample data" : "Load sample data"}</button>
            </div></div>
          </div>`;
          return `<div class="settings-tabs" role="tablist" aria-label="Settings sections">
            <button type="button" role="tab" aria-selected="${settingsTab === "salon"}" class="${settingsTab === "salon" ? "is-active" : ""}" onclick="setSettingsTab('salon')">Salon Settings</button>
            <button type="button" role="tab" aria-selected="${settingsTab === "activity"}" class="${settingsTab === "activity" ? "is-active" : ""}" onclick="setSettingsTab('activity')">User Log</button>
          </div>
          <div class="settings-tab-content">${settingsTab === "activity" ? renderUserLogPanel() : salonSettings}</div>`;
        }

        window.savePromo = function (e) {
          e.preventDefault();
          api("/api/settings/promo", {
            method: "PUT",
            body: {
              title: $("#setPromoTitle").val(),
              desc: $("#setPromoDesc").val(),
            },
          })
            .then((saved) => {
              $("#promoTitle").text(saved.title);
              $("#promoDesc").text(saved.desc);
              showToast(
                "Offer updated",
                "The customer banner now shows your changes.",
                true,
              );
            })
            .catch(fail);
        };

        window.savePaymentDetails = function (e) {
          e.preventDefault();
          api("/api/settings/payment", {
            method: "PUT",
            body: {
              gcashMobileNumber: $("#setGcashMobileNumber").val(),
              gcashAccountName: $("#setGcashAccountName").val(),
              instructions: $("#setPaymentInstructions").val(),
            },
          })
            .then((saved) => {
              salonPaymentSettings = {
                gcashMobileNumber: saved.gcashMobileNumber,
                gcashAccountName: saved.gcashAccountName,
                instructions: saved.instructions,
              };
              salonPaymentSettingsLoaded = true;
              renderSalonPaymentSettings();
              if (onlineBookingSelection) renderOnlineBookingSelection();
              showToast(
                "Payment details saved",
                "Online checkout now shows the latest GCash payment settings.",
                true,
              );
            })
            .catch(fail);
        };

        window.toggleSample = function () {
          const remove = bookings.some((b) => b.sample);
          api("/api/demo-data", { method: remove ? "DELETE" : "POST" })
            .then(() => api("/api/bookings"))
            .then((data) => {
              bookings = data.bookings;
              renderBookingQueue();
              refreshWs();
              renderWs();
            })
            .catch(fail);
        };

        // --- CUSTOMER BOOKINGS: AVAIL + ADD-ONS ---
        const couponAlreadyUsedMessage =
          "You have already used your one-time coupon. Each account is allowed to redeem only one coupon.";
        function showAccountRequiredModal(action) {
          const isFeedback = action === "feedback";
          $("#accountRequiredEyebrow").text(
            isFeedback ? "Share your salon experience" : "Your salon visit starts here",
          );
          $("#accountRequiredTitle").text(
            isFeedback ? "Sign in to share feedback" : "Sign in to book",
          );
          $("#accountRequiredDescription").text(
            isFeedback
              ? "Create a customer account or sign in to share your experience and leave a review."
              : "Create a customer account or sign in to choose your service and appointment time.",
          );
          bootstrap.Modal.getOrCreateInstance(
            document.getElementById("accountRequiredModal"),
          ).show();
        }

        function requireLogin() {
          if (isStaffUser()) {
            showToast(
              "Customer action",
              "Staff and owner accounts can't place bookings.",
              false,
            );
            return false;
          }
          if (currentUser) return true;
          showAccountRequiredModal("booking");
          return false;
        }

        let onlineBookingSelection = null;
        let bookingCouponOffers = [];
        let bookingCouponUsed = false;
        let bookingCouponLoading = false;
        let bookingCouponError = "";
        let selectedCouponId = "";
        let bookingCouponRequest = 0;
        let bookingReceiptPreviewUrl = "";
        let appointmentAvailability = {
          date: "",
          slots: [],
          loading: false,
          error: "",
          stationActive: true,
        };
        let appointmentAvailabilityRequest = 0;
        let bookingIsSubmitting = false;
        let receiptVerificationRequest = 0;
        let receiptOcrStatus = "idle";
        let receiptOcrMessage = "";
        let verifiedReceiptKey = "";
        const receiptImageTypes = [
          "image/jpeg",
          "image/jpg",
          "image/png",
          "image/webp",
        ];

        function checkoutServiceIds() {
          if (!onlineBookingSelection) return [];
          return [
            onlineBookingSelection.serviceId,
            ...onlineBookingSelection.addonIds,
          ].filter(Boolean);
        }

        function selectedBookingCoupon() {
          if (bookingCouponUsed || !selectedCouponId) return null;
          return (
            bookingCouponOffers.find(
              (offer) => Number(offer.id) === Number(selectedCouponId),
            ) || null
          );
        }

        function renderBookingCouponSelect() {
          const selector = $("#bookingCouponSelect");
          if (!selector.length) return;
          const hasOffers = bookingCouponOffers.length > 0;
          const options = bookingCouponUsed
            ? '<option value="">One-time coupon already used</option>'
            : `<option value="">No offer</option>${bookingCouponOffers
                .map(
                  (offer) =>
                    `<option value="${Number(offer.id)}">${esc(offer.title)} · ${Number(offer.discountPercent).toFixed(2).replace(/\.00$/, "")}% off (${esc(offer.code)})</option>`,
                )
                .join("")}`;
          selector
            .html(options)
            .val(bookingCouponUsed ? "" : selectedCouponId)
            .prop(
              "disabled",
              bookingCouponUsed ||
                bookingCouponLoading ||
                Boolean(bookingCouponError) ||
                !hasOffers,
            );
          const message = bookingCouponUsed
            ? couponAlreadyUsedMessage
            : bookingCouponLoading
              ? "Loading available offers..."
              : bookingCouponError
                ? "Offers could not be loaded. You can continue without an offer."
                : hasOffers
                  ? "Choose an offer to apply its discount."
                  : "There are no active offers right now.";
          $("#bookingCouponMessage")
            .text(message)
            .toggleClass("text-danger", bookingCouponUsed)
            .toggleClass("text-muted", !bookingCouponUsed);
        }

        async function loadBookingCoupons() {
          const requestId = ++bookingCouponRequest;
          bookingCouponLoading = true;
          bookingCouponError = "";
          renderBookingCouponSelect();
          try {
            const data = await api("/api/coupons");
            if (requestId !== bookingCouponRequest) return;
            bookingCouponOffers = Array.isArray(data.offers)
              ? data.offers
              : [];
            bookingCouponUsed = Boolean(data.hasRedeemed);
            if (bookingCouponUsed) selectedCouponId = "";
          } catch (error) {
            if (requestId !== bookingCouponRequest) return;
            bookingCouponOffers = [];
            bookingCouponUsed = false;
            bookingCouponError =
              error && error.message
                ? error.message
                : "Offers could not be loaded.";
          } finally {
            if (requestId === bookingCouponRequest) {
              bookingCouponLoading = false;
              renderBookingCouponSelect();
              if (onlineBookingSelection) renderOnlineBookingSelection();
            }
          }
        }

        function receiptVerificationKey(file) {
          const services = checkoutServiceIds()
            .map((id) => {
              const service = servicesData.find(
                (item) => Number(item.id) === Number(id),
              );
              return `${Number(id)}:${Number(service?.price || 0)}`;
            })
            .sort();
          return JSON.stringify([
            file.name,
            file.size,
            file.lastModified,
            file.type,
            services,
            selectedCouponId,
            Number(selectedBookingCoupon()?.discountPercent || 0),
          ]);
        }

        function showReceiptOcrStatus(message, status) {
          const className =
            status === "verified"
              ? "text-success"
              : status === "error"
                ? "text-danger"
                : "text-muted";
          $("#bookingReceiptOcrStatus")
            .removeClass("text-success text-danger text-muted")
            .addClass(className)
            .text(message);
        }

        async function verifyReceiptAmountForSelection(file) {
          if (!file || !onlineBookingSelection) return;
          const key = receiptVerificationKey(file);
          const requestId = ++receiptVerificationRequest;
          receiptOcrStatus = "processing";
          receiptOcrMessage = "Verifying your payment receipt...";
          verifiedReceiptKey = "";
          showReceiptOcrStatus(receiptOcrMessage, receiptOcrStatus);
          $("#bookingPaymentError").text("");
          updateOnlineBookingSubmitState();

          const form = new FormData();
          form.append("verifyOnly", "true");
          form.append("serviceId", String(onlineBookingSelection.serviceId));
          form.append(
            "addonIds",
            JSON.stringify(onlineBookingSelection.addonIds),
          );
          const coupon = selectedBookingCoupon();
          if (coupon) form.append("couponId", String(coupon.id));
          form.append("paymentMethod", $("#bookingPaymentMethod").val());
          form.append("receipt", file);
          try {
            const result = await apiFormData("/api/bookings", form);
            if (
              requestId !== receiptVerificationRequest ||
              key !== receiptVerificationKey(file)
            ) {
              return;
            }
            if (!result.receiptVerified) {
              throw new Error("The receipt amount could not be verified.");
            }
            receiptOcrStatus = "verified";
            receiptOcrMessage =
              "Receipt amount verified. You may now submit your booking.";
            verifiedReceiptKey = key;
            showReceiptOcrStatus(receiptOcrMessage, receiptOcrStatus);
          } catch (error) {
            if (
              requestId !== receiptVerificationRequest ||
              key !== receiptVerificationKey(file)
            ) {
              return;
            }
            receiptOcrStatus = "error";
            verifiedReceiptKey = "";
            receiptOcrMessage =
              error && error.message
                ? error.message
                : "The payment amount could not be detected. Upload a clearer receipt.";
            showReceiptOcrStatus(receiptOcrMessage, receiptOcrStatus);
          } finally {
            if (requestId === receiptVerificationRequest) {
              updateOnlineBookingSubmitState();
            }
          }
        }

        function renderOnlineBookingSelection() {
          if (!onlineBookingSelection) return;
          const ids = [
            onlineBookingSelection.serviceId,
            ...onlineBookingSelection.addonIds,
          ].filter(Boolean);
          const selected = ids
            .map((id) =>
              servicesData.find((service) => Number(service.id) === Number(id)),
            )
            .filter(Boolean);
          const originalTotal =
            Math.round(
              selected.reduce(
                (sum, service) => sum + Number(service.price || 0),
                0,
              ) * 100,
            ) / 100;
          let coupon = selectedBookingCoupon();
          if (selectedCouponId && !coupon) selectedCouponId = "";
          coupon = selectedBookingCoupon();
          const discountPercent = Number(coupon?.discountPercent || 0);
          const discountAmount =
            Math.round(((originalTotal * discountPercent) / 100) * 100) / 100;
          const total = Math.round((originalTotal - discountAmount) * 100) / 100;
          const downpayment = Math.round(total * 0.2 * 100) / 100;
          const balance = Math.round((total - downpayment) * 100) / 100;
          $("#bookingPaymentItems").html(
            selected.length
              ? selected
                  .map(
                    (service) => `
                      <div class="booking-service-row">
                        <span>${esc(service.title)}</span>
                        <span class="d-flex align-items-center gap-2"><strong>${peso(service.price)}</strong><button type="button" class="btn btn-sm btn-link text-danger p-0" aria-label="Remove ${esc(service.title)}" onclick="removeCheckoutService(${Number(service.id)})"><i class="fa-solid fa-xmark"></i></button></span>
                      </div>`,
                  )
                  .join("")
              : '<div class="text-muted">Select at least one service to continue.</div>',
          );
          const remaining = servicesData.filter(
            (service) =>
              service.active !== false &&
              !ids.includes(Number(service.id)),
          );
          $("#checkoutAddService").html(
            remaining.length && ids.length < 11
              ? remaining
                  .map(
                    (service) =>
                      `<option value="${Number(service.id)}">${esc(service.title)} · ${peso(service.price)}</option>`,
                  )
                  .join("")
              : '<option value="">All available services selected</option>',
          );
          $("#checkoutAddService")
            .closest(".input-group")
            .toggleClass("d-none", !remaining.length || ids.length >= 11);
          renderBookingCouponSelect();
          $("#bookingOriginalTotal").text(peso(originalTotal));
          $("#bookingDiscountLabel").text(
            `Discount (${discountPercent.toFixed(2).replace(/\.00$/, "")}%)`,
          );
          $("#bookingDiscountAmount").text(`−${peso(discountAmount)}`);
          $("#bookingBillTotal").text(peso(total));
          $("#bookingDownpayment").text(peso(downpayment));
          $("#bookingBalance").text(peso(balance));
          renderSalonPaymentSettings();
          $("#bookingPaymentError").text("");
          updateOnlineBookingSubmitState();
        }

        function onlineBookingMissingFields() {
          const missing = [];
          const selectedServiceCount = onlineBookingSelection
            ? [
                onlineBookingSelection.serviceId,
                ...onlineBookingSelection.addonIds,
              ].filter((id) =>
                servicesData.some(
                  (service) => Number(service.id) === Number(id),
                ),
              ).length
            : 0;
          if (!selectedServiceCount) missing.push("Select at least one service.");

          const date = $("#bookingAppointmentDate").val();
          const minDate = $("#bookingAppointmentDate").attr("min");
          if (
            appointmentAvailability.stationActive === false ||
            serviceStationActive === false
          ) {
            missing.push(
              "The salon service station is inactive. New appointments are temporarily unavailable.",
            );
          }
          if (!date || (minDate && date < minDate)) {
            missing.push("Choose today or a future appointment date.");
          } else if (appointmentAvailability.loading) {
            missing.push("Wait while available appointment times are checked.");
          } else {
            const time = $("#bookingAppointmentTime").val();
            const slotAvailable =
              appointmentAvailability.date === date &&
              appointmentAvailability.slots.some(
                (slot) => slot.time === time && slot.available,
              );
            if (!slotAvailable) missing.push("Choose an available appointment time.");
          }

          const file = $("#bookingReceiptFile")[0].files[0];
          if (
            !file ||
            !receiptImageTypes.includes(file.type) ||
            file.size > 5 * 1024 * 1024
          ) {
            missing.push("Upload a valid JPEG, JPG, PNG, or WebP proof of payment (5 MB maximum).");
          } else if (receiptOcrStatus === "processing") {
            missing.push("Wait while the payment receipt is being verified.");
          } else if (
            receiptOcrStatus !== "verified" ||
            verifiedReceiptKey !== receiptVerificationKey(file)
          ) {
            missing.push("Verify the receipt amount before submitting.");
          }
          if (!$("#bookingReceiptAmountVisible").is(":checked")) {
            missing.push("Confirm that the payment amount is clearly visible in the receipt image.");
          }
          if (!["GCash", "Maya", "Bank"].includes($("#bookingPaymentMethod").val())) {
            missing.push("Choose a payment method.");
          }
          const settingsError = paymentSettingsError();
          if (settingsError) missing.push(settingsError);
          return missing;
        }

        function updateOnlineBookingSubmitState() {
          const missing = onlineBookingMissingFields();
          $("#bookingPaymentValidation")
            .html(
              missing.length
                ? `<ul>${missing.map((message) => `<li>${esc(message)}</li>`).join("")}</ul>`
                : "",
            )
            .toggleClass("d-none", !missing.length);
          $("#submitOnlineBooking").prop(
            "disabled",
            bookingIsSubmitting || missing.length > 0,
          );
        }

        function resetOnlineBookingCheckout() {
          $("#bookingAppointmentDate").val("");
          $("#bookingAppointmentTime")
            .html('<option value="">Select a date first</option>')
            .prop("disabled", true);
          $("#bookingPaymentMethod").val("GCash");
          $("#bookingReferenceNo").val("");
          $("#bookingReceiptFile").val("");
          $("#bookingReceiptAmountVisible").prop("checked", false);
          $("#bookingReceiptFilename").text("");
          $("#bookingScheduleMessage").text("");
          $("#bookingPaymentError").text("");
          if (bookingReceiptPreviewUrl) {
            URL.revokeObjectURL(bookingReceiptPreviewUrl);
            bookingReceiptPreviewUrl = "";
          }
          $("#bookingReceiptPreview").addClass("d-none").attr("src", "");
          appointmentAvailability = {
            date: "",
            slots: [],
            loading: false,
            error: "",
            stationActive: serviceStationActive !== false,
          };
          receiptVerificationRequest += 1;
          receiptOcrStatus = "idle";
          receiptOcrMessage = "";
          verifiedReceiptKey = "";
          selectedCouponId = "";
          showReceiptOcrStatus("", receiptOcrStatus);
          bookingIsSubmitting = false;
          updateOnlineBookingSubmitState();
        }

        async function loadAppointmentAvailability(date) {
          const requestId = ++appointmentAvailabilityRequest;
          const selectedTime = $("#bookingAppointmentTime").val();
          appointmentAvailability = {
            date: date || "",
            slots: [],
            loading: true,
            error: "",
            stationActive: serviceStationActive !== false,
          };
          $("#bookingAppointmentTime")
            .html('<option value="">Checking available times…</option>')
            .prop("disabled", true);
          $("#bookingScheduleMessage").text("Checking the salon schedule and bookings…");
          updateOnlineBookingSubmitState();
          try {
            const path = date
              ? `/api/bookings/availability?date=${encodeURIComponent(date)}`
              : "/api/bookings/availability";
            const data = await api(path);
            if (requestId !== appointmentAvailabilityRequest) return;
            const availableDate = String(data.date || "");
            $("#bookingAppointmentDate")
              .attr("min", String(data.today || ""))
              .val(availableDate);
            appointmentAvailability = {
              date: availableDate,
              slots: Array.isArray(data.slots) ? data.slots : [],
              loading: false,
              error: "",
              stationActive: data.stationActive !== false,
            };
            const slots = appointmentAvailability.slots;
            $("#bookingAppointmentTime")
              .html(
                '<option value="">Select an available time</option>' +
                  slots
                    .map((slot) => {
                      const reason =
                        slot.reason === "booked"
                          ? " — Booked"
                          : slot.reason === "past"
                            ? " — Past"
                            : "";
                      return `<option value="${esc(slot.time)}" ${slot.available ? "" : "disabled"}>${esc(slot.time)}${reason}</option>`;
                    })
                    .join(""),
              )
              .prop("disabled", slots.length === 0);
            const stillAvailable = slots.some(
              (slot) => slot.time === selectedTime && slot.available,
            );
            $("#bookingAppointmentTime").val(stillAvailable ? selectedTime : "");
            const availableCount = slots.filter((slot) => slot.available).length;
            $("#bookingScheduleMessage").text(
              !appointmentAvailability.stationActive
                ? "The salon service station is inactive. Online appointments are temporarily paused."
                : slots.length
                ? `${availableCount} hourly time${availableCount === 1 ? "" : "s"} available. Booked and past times are disabled.`
                : "No operating hours are configured for this date.",
            );
          } catch (error) {
            if (requestId !== appointmentAvailabilityRequest) return;
            appointmentAvailability = {
              date: date || "",
              slots: [],
              loading: false,
              error:
                error && error.message
                  ? error.message
                  : "Appointment times could not be loaded.",
              stationActive: serviceStationActive !== false,
            };
            $("#bookingAppointmentTime")
              .html('<option value="">Times unavailable</option>')
              .prop("disabled", true);
            $("#bookingScheduleMessage").text(appointmentAvailability.error);
          }
          updateOnlineBookingSubmitState();
        }

        function addBooking(serviceId, addonIds) {
          resetOnlineBookingCheckout();
          onlineBookingSelection = { serviceId, addonIds };
          renderOnlineBookingSelection();
          new bootstrap.Modal(
            document.getElementById("bookingPaymentModal"),
          ).show();
          loadBookingCoupons();
          loadAppointmentAvailability();
        }

        window.addCheckoutService = function () {
          if (!onlineBookingSelection) return;
          const serviceId = Number($("#checkoutAddService").val());
          if (!serviceId) return;
          const ids = [
            onlineBookingSelection.serviceId,
            ...onlineBookingSelection.addonIds,
          ].filter(Boolean);
          ids.push(serviceId);
          onlineBookingSelection = { serviceId: ids[0], addonIds: ids.slice(1) };
          renderOnlineBookingSelection();
          const file = $("#bookingReceiptFile")[0].files[0];
          if (file) verifyReceiptAmountForSelection(file);
        };

        window.removeCheckoutService = function (serviceId) {
          if (!onlineBookingSelection) return;
          const ids = [
            onlineBookingSelection.serviceId,
            ...onlineBookingSelection.addonIds,
          ].filter((id) => Number(id) !== Number(serviceId));
          onlineBookingSelection = {
            serviceId: ids[0] || null,
            addonIds: ids.slice(1),
          };
          renderOnlineBookingSelection();
          const file = $("#bookingReceiptFile")[0].files[0];
          if (file) verifyReceiptAmountForSelection(file);
        };

        async function apiFormData(
          path,
          formData,
          fallbackError = "The booking could not be submitted.",
          method = "POST",
        ) {
          const response = await fetch(path, {
            method,
            credentials: "same-origin",
            body: formData,
          });
          let data = {};
          try {
            data = await response.json();
          } catch {
            data = {};
          }
          if (!response.ok) {
            throw new Error(
              data.error || fallbackError,
            );
          }
          return data;
        }

        async function submitOnlineBooking(event) {
          event.preventDefault();
          if (!requireLogin()) return;
          const missing = onlineBookingMissingFields();
          if (missing.length) {
            $("#bookingPaymentError").text(missing.join(" "));
            updateOnlineBookingSubmitState();
            return;
          }
          const file = $("#bookingReceiptFile")[0].files[0];
          const form = new FormData();
          form.append("serviceId", String(onlineBookingSelection.serviceId));
          form.append("addonIds", JSON.stringify(onlineBookingSelection.addonIds));
          form.append("appointment_date", $("#bookingAppointmentDate").val());
          form.append("appointment_time", $("#bookingAppointmentTime").val());
          form.append("paymentMethod", $("#bookingPaymentMethod").val());
          form.append("referenceNo", $("#bookingReferenceNo").val());
          const coupon = selectedBookingCoupon();
          if (coupon) form.append("couponId", String(coupon.id));
          form.append(
            "amountVisible",
            $("#bookingReceiptAmountVisible").is(":checked") ? "true" : "false",
          );
          form.append("receipt", file);
          bookingIsSubmitting = true;
          updateOnlineBookingSubmitState();
          $("#bookingPaymentError").text("");
          try {
            const { booking } = await apiFormData("/api/bookings", form);
            bookings.unshift(booking);
            onlineBookingSelection = null;
            bootstrap.Modal.getInstance(
              document.getElementById("bookingPaymentModal"),
            ).hide();
            refreshWs();
            renderBookingQueue();
            showToast(
              "Booking submitted",
              "Your booking is pending while staff verifies the downpayment receipt.",
              true,
            );
          } catch (error) {
            const message =
              error && error.message
                ? error.message
                : "The booking could not be submitted.";
            $("#bookingPaymentError").text(
              message,
            );
            if (message.includes("one-time coupon")) {
              loadBookingCoupons();
            }
            if (
              message.toLowerCase().includes("amount") ||
              message.toLowerCase().includes("receipt")
            ) {
              receiptOcrStatus = "error";
              verifiedReceiptKey = "";
              receiptOcrMessage = message;
              showReceiptOcrStatus(receiptOcrMessage, receiptOcrStatus);
            }
            if (
              error &&
              error.message &&
              error.message.includes("no longer available")
            ) {
              await loadAppointmentAvailability(
                $("#bookingAppointmentDate").val(),
              );
            }
          } finally {
            bookingIsSubmitting = false;
            updateOnlineBookingSubmitState();
          }
        }

        $("#bookingPaymentForm").on("submit", submitOnlineBooking);
        $("#bookingCouponSelect").on("change", function () {
          selectedCouponId = String(this.value || "");
          receiptVerificationRequest += 1;
          receiptOcrStatus = "idle";
          receiptOcrMessage = "";
          verifiedReceiptKey = "";
          showReceiptOcrStatus("", receiptOcrStatus);
          renderOnlineBookingSelection();
          const file = $("#bookingReceiptFile")[0].files[0];
          if (file) verifyReceiptAmountForSelection(file);
        });
        $("#bookingAppointmentDate").on("change", function () {
          const date = this.value;
          $("#bookingAppointmentTime").val("");
          $("#bookingPaymentError").text("");
          if (date) {
            loadAppointmentAvailability(date);
          } else {
            appointmentAvailabilityRequest += 1;
            appointmentAvailability = {
              date: "",
              slots: [],
              loading: false,
              error: "",
            };
            $("#bookingAppointmentTime")
              .html('<option value="">Select a date first</option>')
              .prop("disabled", true);
            $("#bookingScheduleMessage").text("Choose an appointment date.");
            updateOnlineBookingSubmitState();
          }
        });
        $("#bookingAppointmentTime, #bookingPaymentMethod, #bookingReceiptAmountVisible").on("change", function () {
          $("#bookingPaymentError").text("");
          updateOnlineBookingSubmitState();
        });
        $("#bookingPaymentModal").on("hidden.bs.modal", function () {
          if (bookingReceiptPreviewUrl) {
            URL.revokeObjectURL(bookingReceiptPreviewUrl);
            bookingReceiptPreviewUrl = "";
          }
          $("#bookingReceiptPreview").addClass("d-none").attr("src", "");
        });
        $("#bookingReceiptFile").on("change", function () {
          const file = this.files && this.files[0];
          const preview = $("#bookingReceiptPreview");
          receiptVerificationRequest += 1;
          receiptOcrStatus = "idle";
          receiptOcrMessage = "";
          verifiedReceiptKey = "";
          showReceiptOcrStatus("", receiptOcrStatus);
          if (bookingReceiptPreviewUrl) {
            URL.revokeObjectURL(bookingReceiptPreviewUrl);
            bookingReceiptPreviewUrl = "";
          }
          if (!file) {
            $("#bookingReceiptFilename").text("");
            preview.addClass("d-none").attr("src", "");
            updateOnlineBookingSubmitState();
            return;
          }
          if (
            !receiptImageTypes.includes(file.type) ||
            file.size > 5 * 1024 * 1024
          ) {
            this.value = "";
            $("#bookingReceiptFilename").text("");
            preview.addClass("d-none").attr("src", "");
            $("#bookingPaymentError").text(
              "Only JPEG, JPG, PNG, or WebP images up to 5 MB are accepted.",
            );
            receiptOcrStatus = "error";
            receiptOcrMessage =
              "Only JPEG, JPG, PNG, or WebP images up to 5 MB are accepted.";
            showReceiptOcrStatus(receiptOcrMessage, receiptOcrStatus);
            updateOnlineBookingSubmitState();
            return;
          }
          $("#bookingReceiptFilename").text(file.name);
          $("#bookingPaymentError").text("");
          bookingReceiptPreviewUrl = URL.createObjectURL(file);
          preview.attr("src", bookingReceiptPreviewUrl).removeClass("d-none");
          verifyReceiptAmountForSelection(file);
        });

        window.availService = function (id) {
          if (!requireLogin()) return;
          const s = servicesData.find((x) => x.id === id);
          if (s) addBooking(s.id, []);
        };

        let addonBaseId = null;
        window.openAddonPicker = function (id) {
          if (!requireLogin()) return;
          const base = servicesData.find((x) => x.id === id);
          if (!base) return;
          addonBaseId = id;
          $("#addonValidationError").addClass("d-none").text("");
          $("#addonFor").text(
            "Add-ons for: " + base.title + ". Pick one or more services.",
          );
          const opts = $("#addonOptions");
          opts.empty();
          servicesData
            .filter((x) => x.id !== id)
            .forEach((s) => {
              opts.append(`
                        <label class="d-flex justify-content-between align-items-center p-3 border rounded-3" style="cursor:pointer;">
                            <span><input type="checkbox" class="form-check-input me-2 addon-check" value="${s.id}">${esc(s.title)}</span>
                            <strong class="text-pink">${peso(s.price)}</strong>
                        </label>
                    `);
            });
          opts.off("change.addonValidation").on(
            "change.addonValidation",
            ".addon-check",
            () => $("#addonValidationError").addClass("d-none").text(""),
          );
          new bootstrap.Modal(document.getElementById("addonModal")).show();
        };

        window.confirmAddon = function () {
          const ids = $(".addon-check:checked")
            .map(function () {
              return parseInt(this.value);
            })
            .get();
          if (ids.length === 0) {
            $("#addonValidationError")
              .text("Select at least one add-on before sending your request.")
              .removeClass("d-none");
            $("#addonOptions .addon-check").first().trigger("focus");
            return;
          }
          if (ids.length > 10) {
            $("#addonValidationError")
              .text("Choose no more than 10 add-ons.")
              .removeClass("d-none");
            $("#addonOptions .addon-check:checked").last().trigger("focus");
            return;
          }
          $("#addonValidationError").addClass("d-none").text("");
          const base = servicesData.find((x) => x.id === addonBaseId);
          const modal = document.getElementById("addonModal");
          $(modal).one("hidden.bs.modal", () => addBooking(base.id, ids));
          bootstrap.Modal.getInstance(modal).hide();
        };

        // --- STAFF: ACCEPT / REJECT ---
        function statusBadgeClass(status) {
          return status === "Pending"
            ? "bg-warning text-dark"
            : status === "Accepted"
              ? "bg-success"
              : "bg-danger";
        }

        function renderBookingQueue() {
          updatePaymentSummary();
          const box = $("#bookingQueue");
          box.empty();
          if (bookings.length === 0) {
            box.html(
              '<div class="text-center py-4 bg-white rounded-4 shadow-sm text-muted">No service requests yet.</div>',
            );
            return;
          }
          bookings.forEach((b) => {
            const addonText = b.addons.length
              ? `<div class="small text-muted">Add-ons: ${esc(b.addons.join(", "))}</div>`
              : "";
            const verifiedOnline =
              b.bookingType !== "online" ||
              ["partial_paid", "paid"].includes(b.paymentStatus);
            const actions =
              b.status === "Pending"
                ? `
                        <div class="d-flex gap-2 mt-2">
                            <button class="btn btn-sm btn-success rounded-pill flex-fill fw-bold" ${verifiedOnline ? "" : "disabled title=\"Verify the receipt before accepting\""} onclick="decideBooking(${b.id}, 'Accepted')"><i class="fa-solid fa-check me-1"></i>Accept</button>
                            <button class="btn btn-sm btn-outline-danger rounded-pill flex-fill fw-bold" onclick="openCancellationModal(${b.id})"><i class="fa-solid fa-xmark me-1"></i>Cancel</button>
                        </div>
                        ${b.bookingType === "online" && !verifiedOnline ? '<div class="small text-warning-emphasis mt-2">Verify the downpayment receipt before accepting.</div>' : ""}`
                : "";
            const receiptActions =
              b.hasPaymentProof || (b.payments || []).length
                ? `<div class="d-flex gap-2 mt-2">
                    <button class="btn btn-sm btn-outline-dark rounded-pill flex-fill" onclick="viewPaymentReceipt(${b.id})"><i class="fa-solid fa-eye me-1"></i>View Receipt</button>
                    ${b.status === "Pending" && b.paymentStatus === "for_verification" ? `<button class="btn btn-sm btn-outline-success rounded-pill flex-fill" onclick="verifyBookingReceipt(${b.id})"><i class="fa-solid fa-check me-1"></i>Verify</button>` : ""}
                  </div>`
                : "";
            const refundAction =
              b.cancellationReason && b.hasRefundProof
                ? `<button class="btn btn-sm btn-outline-danger rounded-pill mt-2" type="button" onclick="viewCancellationDetails(${b.id})"><i class="fa-solid fa-receipt me-1"></i>View refund proof</button>`
                : "";
            const statusLabel =
              b.status === "Cancelled" ||
              (b.status === "Rejected" && b.cancellationReason)
                ? "Cancelled"
                : b.status;
            const paymentStateLabel = {
              unpaid: "Unpaid",
              for_verification: "Receipt for verification",
              partial_paid: "Partially paid",
              paid: "Paid",
            }[b.paymentStatus] || "Unpaid";
            const visiblePaymentState =
              b.cancellationReason && b.hasRefundProof
                ? "Refund proof recorded"
                : paymentStateLabel;
            box.append(`
                        <div class="card request-card order-addon p-3">
                            <div class="d-flex justify-content-between align-items-center mb-1">
                                <span class="badge bg-dark rounded-pill">${esc(b.station)} &middot; ${esc(b.customer)}</span>
                                <span class="badge ${statusBadgeClass(b.status)} rounded-pill">${esc(statusLabel)}</span>
                            </div>
                            <div class="d-flex justify-content-between align-items-center gap-2">
                              <h5 class="fw-bold my-1 font-heading">${esc(b.service)}</h5>
                              <span class="badge ${b.bookingType === "walk_in" ? "bg-secondary-subtle text-secondary" : "bg-info-subtle text-info-emphasis"}">${b.bookingType === "walk_in" ? "Walk-In" : "Online"}</span>
                            </div>
                            ${addonText}
                            <small class="text-muted d-block"><i class="fa-regular fa-clock me-1"></i>${bookingAppointmentText(b)}</small>
                            <div class="small text-muted mt-1">${visiblePaymentState}${b.collected && !b.hasRefundProof ? ` · collected ${peso(b.collected)} · balance ${peso(b.balance)}` : ""}</div>
                            ${receiptActions}${actions}${refundAction}${isOwner() ? "" : paymentActionHtml(b)}
                        </div>
                    `);
          });
        }

        window.openBookingReceipt = function (id) {
          window.viewPaymentReceipt(id);
        };

        window.viewPaymentReceipt = function (id) {
          if (!isStaffUser()) return;
          const booking = bookings.find(
            (item) => Number(item.id) === Number(id),
          );
          if (!booking) return;
          const payments = booking.payments || [];
          const downpayment = payments.find(
            (payment) => payment.kind === "Downpayment",
          );
          const downpaymentDate = downpayment
            ? `${esc(paymentDateLabel(downpayment.paidDate || booking.date))}${downpayment.paidAt ? ` · ${esc(downpayment.paidAt)}` : ""}`
            : booking.paymentVerifiedAt
              ? esc(booking.paymentVerifiedAt)
              : "Awaiting verification";
          const paymentStatusLabel = {
            unpaid: "Unpaid",
            for_verification: "Awaiting verification",
            partial_paid: "Partially paid",
            paid: "Paid",
          }[booking.paymentStatus] || "Unpaid";
          const proofPanel = booking.hasPaymentProof
            ? `<section class="payment-proof-card">
                 <h6 class="fw-bold mb-2">Original downpayment proof</h6>
                 <img class="payment-proof-image" src="/api/bookings/${Number(booking.id)}/receipt?view=${Date.now()}" alt="Original uploaded downpayment receipt">
                 <div class="payment-proof-details">
                   <span>Amount paid</span><strong>${peso(downpayment ? downpayment.amount : booking.downpaymentAmount)}</strong>
                   <span>Payment date</span><strong>${downpaymentDate}</strong>
                   <span>Payment method</span><strong>${esc(booking.paymentMethod || (downpayment && downpayment.method) || "Not provided")}</strong>
                   <span>Reference number</span><strong>${esc(booking.referenceNo || "Not provided")}</strong>
                 </div>
               </section>`
            : "";
          const history = payments.length
            ? payments
                .map((payment) => {
                  const imageUrl =
                    payment.hasProof && payment.id
                      ? `/api/bookings/${Number(booking.id)}/payments/${Number(payment.id)}/receipt?view=${Date.now()}`
                      : "";
                  const receiptLabel =
                    payment.method === "Cash" &&
                    String(payment.receipt || "").startsWith("OR-")
                      ? `Official Receipt ${payment.receipt}`
                      : payment.receipt || "Receipt pending";
                  return `
                    <article class="payment-history-entry">
                      <div class="payment-history-heading">
                        <div>
                          <strong>${esc(payment.kind || "Payment")}</strong>
                          <small class="d-block text-muted">${esc(receiptLabel)}</small>
                        </div>
                        <div class="payment-history-amount"><small>Amount paid</small><strong>${peso(payment.amount)}</strong></div>
                      </div>
                      <div class="payment-history-details">
                        <span>Payment date</span><strong>${esc(paymentDateLabel(payment.paidDate || booking.date))}${payment.paidAt ? ` · ${esc(payment.paidAt)}` : ""}</strong>
                        <span>Payment method</span><strong>${esc(payment.method || "Not provided")}</strong>
                        <span>Remaining balance</span><strong>${peso(payment.remainingBalance)}</strong>
                        <span>Processed by</span><strong>${esc(payment.processedBy || "Not recorded")}</strong>
                        ${payment.referenceNo ? `<span>Reference number</span><strong>${esc(payment.referenceNo)}</strong>` : ""}
                        ${Number(payment.change) > 0 ? `<span>Change returned</span><strong>${peso(payment.change)}</strong>` : ""}
                      </div>
                      ${imageUrl ? `<div class="payment-attached-proof"><span class="small fw-semibold">Attached signed slip / receipt</span><img class="payment-proof-image" src="${imageUrl}" alt="Attached payment receipt"></div>` : ""}
                    </article>`;
                })
                .join("")
            : `<p class="small text-muted mb-0">${booking.hasPaymentProof ? "No verified payment transaction is recorded yet." : "No individual payment entries are available."}</p>`;
          $("#receiptReviewTitle").text("Payment History & Receipt");
          $("#receiptReviewDetails").html(
            `<div><strong>${esc(booking.customer || "Customer")}</strong> · ${esc(booking.station || "Station")}</div>
             <div>${esc(booking.service || "Service")}${booking.addons?.length ? ` + ${esc(booking.addons.join(", "))}` : ""}</div>
             ${Number(booking.discountAmount) > 0
               ? `<div>Original total ${peso(booking.originalTotal)}</div>
                  <div class="text-success">${esc(booking.couponTitle || "Coupon")} (${Number(booking.discountPercent)}%) · −${peso(booking.discountAmount)}</div>`
               : ""}
             <div>Final total ${peso(booking.total)} · Balance ${peso(booking.balance)} · Status <strong>${paymentStatusLabel}</strong></div>`,
          );
          $("#paymentReceiptHistory").html(
            `${proofPanel}<h6 class="fw-bold mt-3 mb-2">Payment history</h6>${history}`,
          );
          $("#verifyReceiptButton")
            .toggleClass("d-none", booking.paymentStatus !== "for_verification")
            .data("booking-id", booking.id);
          $("#printReceiptButton").removeClass("d-none");
          bootstrap.Modal.getOrCreateInstance(
            document.getElementById("receiptReviewModal"),
          ).show();
        };

        window.verifyBookingReceipt = function (id) {
          if (!isStaffUser()) return;
          api(`/api/bookings/${id}/verify-receipt`, { method: "POST" })
            .then(({ booking }) => {
              replaceBooking(booking);
              renderBookingQueue();
              refreshWs();
              const modal = bootstrap.Modal.getInstance(
                document.getElementById("receiptReviewModal"),
              );
              if (modal) modal.hide();
            })
            .catch(fail);
        };

        $("#verifyReceiptButton").on("click", function () {
          const bookingId = Number($(this).data("booking-id"));
          if (bookingId) window.verifyBookingReceipt(bookingId);
        });

        window.openWalkInBooking = function () {
          if (!isStaffUser()) return;
          const activeServices = servicesData.filter(
            (service) => service.active !== false,
          );
          $("#walkInService").html(
            activeServices
              .map(
                (service) =>
                  `<option value="${Number(service.id)}">${esc(service.title)} · ${peso(service.price)}</option>`,
              )
              .join(""),
          );
          $("#walkInAddons").html(
            activeServices
              .map(
                (service) =>
                  `<label class="form-check small"><input class="form-check-input walk-in-addon" type="checkbox" value="${Number(service.id)}"> <span class="form-check-label">${esc(service.title)} · ${peso(service.price)}</span></label>`,
              )
              .join(""),
          );
          $("#walkInCustomer").val("");
          $("#walkInError").text("");
          new bootstrap.Modal(document.getElementById("walkInModal")).show();
        };

        window.submitWalkInBooking = function () {
          if (!isStaffUser()) return;
          const customerName = String($("#walkInCustomer").val() || "").trim();
          const serviceId = Number($("#walkInService").val());
          const addonIds = $(".walk-in-addon:checked")
            .map(function () {
              return Number(this.value);
            })
            .get()
            .filter((id) => id !== serviceId);
          if (!customerName || !serviceId) {
            $("#walkInError").text("Enter a customer name and choose a service.");
            return;
          }
          api("/api/bookings/walk-in", {
            method: "POST",
            body: { customerName, serviceId, addonIds },
          })
            .then(({ booking }) => {
              replaceBooking(booking);
              renderBookingQueue();
              refreshWs();
              bootstrap.Modal.getInstance(
                document.getElementById("walkInModal"),
              ).hide();
            })
            .catch((error) =>
              $("#walkInError").text(
                error && error.message
                  ? error.message
                  : "The walk-in booking could not be created.",
              ),
            );
        };

        let cancellationBookingId = null;
        let cancellationPreviewUrl = "";
        let cancellationSubmitting = false;
        window.openCancellationModal = function (id) {
          if (!isStaffUser() || cancellationSubmitting) return;
          const booking = bookings.find(
            (item) => Number(item.id) === Number(id),
          );
          if (!booking || booking.status !== "Pending") return;
          cancellationBookingId = Number(booking.id);
          document.getElementById("bookingCancellationForm").reset();
          $("#bookingCancellationError").text("");
          $("#submitBookingCancellation")
            .prop("disabled", false)
            .html(
              '<i class="fa-solid fa-ban me-1"></i>Confirm cancellation',
            );
          bootstrap.Modal.getOrCreateInstance(
            document.getElementById("bookingCancellationModal"),
          ).show();
        };
        window.previewRefundProof = function (input) {
          const file = input.files && input.files[0];
          $("#bookingCancellationError").text("");
          if (cancellationPreviewUrl) {
            URL.revokeObjectURL(cancellationPreviewUrl);
            cancellationPreviewUrl = "";
          }
          const preview = $("#bookingRefundPreview");
          preview.addClass("d-none").attr("src", "");
          if (!file) return;
          if (
            !["image/jpeg", "image/jpg", "image/png", "image/webp"].includes(
              file.type,
            ) ||
            file.size > 5 * 1024 * 1024
          ) {
            input.value = "";
            $("#bookingCancellationError").text(
              "Choose a JPEG, JPG, PNG, or WebP image up to 5 MB.",
            );
            return;
          }
          cancellationPreviewUrl = URL.createObjectURL(file);
          preview.attr("src", cancellationPreviewUrl).removeClass("d-none");
        };
        $("#bookingCancellationModal").on("hidden.bs.modal", function () {
          if (cancellationPreviewUrl) {
            URL.revokeObjectURL(cancellationPreviewUrl);
            cancellationPreviewUrl = "";
          }
          $("#bookingRefundPreview").addClass("d-none").attr("src", "");
        });
        window.submitBookingCancellation = async function (event) {
          event.preventDefault();
          if (!isStaffUser() || cancellationSubmitting) return;
          const form = document.getElementById("bookingCancellationForm");
          if (!form.reportValidity() || !cancellationBookingId) return;
          const proof = document.getElementById("bookingRefundProof").files[0];
          if (!proof) return;
          const body = new FormData();
          body.append(
            "cancellationReason",
            document.getElementById("bookingCancellationReason").value.trim(),
          );
          body.append("status", "Cancelled");
          body.append("refundProof", proof, proof.name);
          cancellationSubmitting = true;
          $("#submitBookingCancellation")
            .prop("disabled", true)
            .html(
              '<span class="spinner-border spinner-border-sm me-2" aria-hidden="true"></span>Saving cancellation…',
            );
          $("#bookingCancellationError").text("");
          try {
            const { booking } = await api(
              `/api/bookings/${cancellationBookingId}/decision`,
              { method: "PATCH", body },
            );
            if (
              !booking ||
              !["Cancelled", "Rejected"].includes(booking.status) ||
              !booking.cancellationReason ||
              !booking.hasRefundProof
            ) {
              throw new Error(
                "The server did not confirm the cancellation and refund proof. Refresh the bookings and try again.",
              );
            }
            replaceBooking(booking);
            cancellationBookingId = null;
            form.reset();
            bootstrap.Modal.getOrCreateInstance(
              document.getElementById("bookingCancellationModal"),
            ).hide();
            renderBookingQueue();
            refreshWs();
          } catch (error) {
            $("#bookingCancellationError").text(
              error && error.message
                ? error.message
                : "The booking could not be cancelled. Please try again.",
            );
          } finally {
            cancellationSubmitting = false;
            $("#submitBookingCancellation")
              .prop("disabled", false)
              .html(
                '<i class="fa-solid fa-ban me-1"></i>Confirm cancellation',
              );
          }
        };

        window.decideBooking = function (id, status) {
          if (status === "Rejected" || status === "Cancelled") {
            window.openCancellationModal(id);
            return;
          }
          if (status !== "Accepted") return;
          api(`/api/bookings/${id}/decision`, {
            method: "PATCH",
            body: { status },
          })
            .then(({ booking }) => {
              replaceBooking(booking);
              renderBookingQueue();
              refreshWs();
            })
            .catch((error) => {
              fail(error);
              api("/api/bookings")
                .then((data) => {
                  bookings = data.bookings;
                  renderBookingQueue();
                  refreshWs();
                })
                .catch(() => {});
            });
        };

        // --- STAFF: PAYMENTS ---
        let payingId = null;
        let paymentRequestId = null;
        let paymentSubmitting = false;

        function isStaffUser() {
          return (
            currentUser &&
            (currentUser.role === "Owner" || currentUser.role === "Staff")
          );
        }

        function priceOf(title) {
          const svc = servicesData.find((x) => x.title === title);
          return svc ? svc.price : 0;
        }

        function bookingItems(b) {
          return [b.service]
            .concat(b.addons)
            .map((t) => ({ title: t, price: priceOf(t) }));
        }

        function bookingTotal(b) {
          if (typeof b.total === "number") return b.total;
          return bookingItems(b).reduce((sum, i) => sum + i.price, 0);
        }

        function updatePaymentSummary() {
          const realBookings = bookings.filter((booking) => !booking.sample);
          const collected = realBookings
            .reduce((total, booking) => total + Number(booking.collected || 0), 0);
          const paidCount = realBookings.filter((b) => b.paid).length;
          const unpaid = realBookings.filter(
            (b) => b.status === "Accepted" && Number(b.balance || 0) > 0,
          ).length;
          $("#paymentSummary").html(`
                    <div class="col-4"><div class="p-3 bg-white rounded-4 shadow-sm text-center"><small class="text-muted d-block fw-semibold">Collected</small><h5 class="m-0 fw-bold text-success">${peso(collected)}</h5></div></div>
                    <div class="col-4"><div class="p-3 bg-white rounded-4 shadow-sm text-center"><small class="text-muted d-block fw-semibold">Paid Bookings</small><h5 class="m-0 fw-bold">${paidCount}</h5></div></div>
                    <div class="col-4"><div class="p-3 bg-white rounded-4 shadow-sm text-center"><small class="text-muted d-block fw-semibold">Awaiting Payment</small><h5 class="m-0 fw-bold text-danger">${unpaid}</h5></div></div>
                `);
        }

        function paymentHtml(b) {
          const balance = Number(b.balance || 0);
          const collected = Number(b.collected || 0);
          const itemNames = [b.service, ...(b.addons || [])]
            .filter(Boolean)
            .map(esc)
            .join(" + ");
          return `
            <div class="payment-collection-summary">
              <div class="fw-bold">${esc(b.customer || "Customer")} · ${esc(b.station || "Station")}</div>
              <div class="small text-muted mb-3">${itemNames || "Service unavailable"}</div>
              <div class="payment-collection-totals">
                <span>Total bill</span><strong>${peso(bookingTotal(b))}</strong>
                <span>Already paid</span><strong>${peso(collected)}</strong>
                <span>Remaining balance</span><strong class="text-pink">${peso(balance)}</strong>
              </div>
              <label class="form-label fw-semibold mt-3 mb-1" for="payMethod">Payment method</label>
              <select class="form-select" id="payMethod" onchange="onPayMethod(${balance})">
                <option value="Cash">Cash</option>
                <option value="GCash">GCash</option>
                <option value="Maya">Maya</option>
                <option value="Bank">Bank transfer</option>
                <option value="Card">Card</option>
              </select>
              <label class="form-label fw-semibold mt-3 mb-1" for="payReceived">Amount received</label>
              <input type="number" min="0.01" max="${balance}" step="0.01" value="${balance.toFixed(2)}" class="form-control" id="payReceived" placeholder="Payment amount" oninput="updatePayChange(${balance})">
              <div class="small mt-1" id="payChange" aria-live="polite"></div>
              <label class="form-label fw-semibold mt-3 mb-1" for="payProof">Optional: Attach photo of signed slip/receipt</label>
              <input class="form-control" id="payProof" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/jpg,image/png,image/webp" onchange="validatePaymentProof()">
              <div class="small text-muted mt-1">JPEG, JPG, PNG, or WebP · maximum 5 MB</div>
              <div class="small text-danger mt-1" id="payProofError" role="alert"></div>
            </div>`;
        }

        function paymentActionHtml(b) {
          if (b.status !== "Accepted") return "";
          const balance = Number(b.balance || 0);
          const collected = Number(b.collected || 0);
          if (balance <= 0) {
            return `<div class="mt-2 p-2 rounded-3 small" style="background:#E6F6EC;">
              <i class="fa-solid fa-circle-check text-success me-1"></i><strong>Paid in full ${peso(b.total)}</strong>
              <div class="text-muted">Collected ${peso(collected)}${b.receipt ? ` · Last receipt ${esc(b.receipt)}` : ""}</div>
            </div>`;
          }
          return `<div class="mt-2 p-2 rounded-3 small bg-light border">
            ${collected ? `<div class="text-success mb-1">Collected ${peso(collected)} · Balance ${peso(balance)}</div>` : ""}
            <button class="btn btn-sm btn-pink rounded-pill w-100 fw-bold" onclick="openPayment(${Number(b.id)})"><i class="fa-solid fa-credit-card me-1"></i>Collect Balance · ${peso(balance)}</button>
          </div>`;
        }

        window.openPayment = function (id) {
          if (!isStaffUser()) return;
          const booking = bookings.find(
            (item) => Number(item.id) === Number(id),
          );
          if (
            !booking ||
            booking.status !== "Accepted" ||
            Number(booking.balance || 0) <= 0
          ) {
            return;
          }
          payingId = Number(booking.id);
          paymentRequestId = makePaymentRequestId();
          paymentSubmitting = false;
          $("#collectPaymentBody").html(paymentHtml(booking));
          $("#confirmPaymentButton, #collectPaymentModal .btn-close, #collectPaymentModal [onclick='cancelPayment()']")
            .prop("disabled", false);
          bootstrap.Modal.getOrCreateInstance(
            document.getElementById("collectPaymentModal"),
          ).show();
        };

        window.cancelPayment = function () {
          if (paymentSubmitting) return;
          payingId = null;
          paymentRequestId = null;
          const modal = bootstrap.Modal.getInstance(
            document.getElementById("collectPaymentModal"),
          );
          if (modal) modal.hide();
        };

        document
          .getElementById("collectPaymentModal")
          .addEventListener("hidden.bs.modal", function () {
            if (paymentSubmitting) return;
            payingId = null;
            paymentRequestId = null;
            $("#collectPaymentBody").empty();
          });

        window.onPayMethod = function (balance) {
          $("#payReceived").attr(
            "max",
            $("#payMethod").val() === "Cash" ? "" : balance,
          );
          window.updatePayChange(balance);
        };

        window.updatePayChange = function (balance) {
          const received = parseFloat($("#payReceived").val());
          const out = $("#payChange");
          if (isNaN(received)) {
            out.text("");
            return;
          }
          const diff = received - balance;
          out
            .toggleClass("text-danger", diff > 0 && $("#payMethod").val() !== "Cash")
            .toggleClass("text-success", diff >= 0)
            .text(
              diff > 0 && $("#payMethod").val() === "Cash"
                ? "Change: " + peso(diff)
                : diff > 0
                  ? "Payment cannot exceed the remaining balance."
                  : "",
            );
        };

        window.validatePaymentProof = function () {
          const file = $("#payProof")[0]?.files?.[0];
          const message = $("#payProofError");
          message.removeClass("text-muted").addClass("text-danger");
          if (!file) {
            message.text("");
            return true;
          }
          const validTypes = [
            "image/jpeg",
            "image/jpg",
            "image/png",
            "image/webp",
          ];
          if (!validTypes.includes(file.type)) {
            message.text("Choose a JPEG, JPG, PNG, or WebP image.");
            return false;
          }
          if (file.size > 5 * 1024 * 1024) {
            message.text("The attached image must be 5 MB or smaller.");
            return false;
          }
          message.removeClass("text-danger").addClass("text-muted");
          message.text(file.name);
          return true;
        };

        window.confirmPayment = function () {
          if (!isStaffUser()) return;
          const bookingId = Number(payingId);
          const b = bookings.find((x) => Number(x.id) === bookingId);
          if (!b || Number(b.balance || 0) <= 0) return;
          const balance = Number(b.balance);
          const method = $("#payMethod").val();
          const received = parseFloat($("#payReceived").val());
          if (!window.validatePaymentProof()) return;
          if (!Number.isFinite(received) || received <= 0) {
            alert("Enter an amount received greater than zero.");
            return;
          }
          if (method !== "Cash" && received > balance) {
            alert("Payment cannot exceed the remaining balance of " + peso(balance));
            return;
          }
          const requestId = paymentRequestId || makePaymentRequestId();
          paymentRequestId = requestId;
          const form = new FormData();
          form.append("method", method);
          form.append("received", String(received));
          form.append("requestId", requestId);
          const proof = $("#payProof")[0]?.files?.[0];
          if (proof) form.append("proof", proof, proof.name);
          paymentSubmitting = true;
          $("#confirmPaymentButton, #collectPaymentModal .btn-close, #collectPaymentModal [onclick='cancelPayment()']")
            .prop("disabled", true);
          api(`/api/bookings/${bookingId}/payment`, {
            method: "POST",
            body: form,
          })
            .then(({ booking }) => {
              replaceBooking(booking);
              payingId = null;
              paymentRequestId = null;
              paymentSubmitting = false;
              bootstrap.Modal.getInstance(
                document.getElementById("collectPaymentModal"),
              )?.hide();
              renderBookingQueue();
              refreshWs();
            })
            .catch((error) => {
              paymentSubmitting = false;
              $("#confirmPaymentButton, #collectPaymentModal .btn-close, #collectPaymentModal [onclick='cancelPayment()']")
                .prop("disabled", false);
              fail(error);
            });
        };

        window.printPaymentReceipt = function () {
          if (!isStaffUser()) return;
          window.print();
        };

        // --- CUSTOMER: NOTIFICATIONS ---
        function unseenUpdates() {
          if (!currentUser) return [];
          return bookings
            .filter((booking) => booking.customer === currentUser.name)
            .flatMap((booking) => {
              const updates = [];
              if (
                booking.status !== "Pending" &&
                !booking.seen &&
                !booking.statusNotificationHidden
              ) {
                updates.push({ booking, type: "status" });
              }
              if (
                Number(booking.collected || 0) > 0 &&
                !booking.paySeen &&
                !booking.hasRefundProof &&
                !booking.paymentNotificationHidden
              ) {
                updates.push({ booking, type: "payment" });
              }
              return updates;
            });
        }

        window.updateCustomerNotification = async function (id, type, action) {
          if (!isGuest() || !["status", "payment"].includes(type)) return;
          if (!["read", "delete"].includes(action)) return;
          const booking = bookings.find(
            (item) =>
              Number(item.id) === Number(id) &&
              item.customer === currentUser.name,
          );
          if (!booking) return;

          const isStatus = type === "status";
          const readKey = isStatus ? "seen" : "paySeen";
          const hiddenKey = isStatus
            ? "statusNotificationHidden"
            : "paymentNotificationHidden";
          const requestKey =
            action === "read"
              ? isStatus
                ? "statusReadIds"
                : "paymentReadIds"
              : isStatus
                ? "statusHiddenIds"
                : "paymentHiddenIds";
          const previousRead = Boolean(booking[readKey]);
          const previousHidden = Boolean(booking[hiddenKey]);
          booking[readKey] = true;
          if (action === "delete") booking[hiddenKey] = true;
          updateNotifBadge();
          try {
            await api("/api/bookings/flags", {
              method: "POST",
              body: { [requestKey]: [Number(booking.id)] },
            });
          } catch (error) {
            booking[readKey] = previousRead;
            booking[hiddenKey] = previousHidden;
            updateNotifBadge();
            fail(error);
          }
        };

        function updateNotifBadge() {
          const n = unseenUpdates().length;
          $("#notifBadge")
            .text(n)
            .toggleClass("d-none", n === 0);
          if (currentUser && currentUser.role === "Guest") {
            $("#tbBadge")
              .text(n)
              .toggleClass("d-none", n === 0);
            renderCust();
          }
        }

        function showToast(title, body, ok) {
          const el = $(`
                    <div class="toast align-items-center text-white border-0 ${ok ? "bg-success" : "bg-danger"}" role="alert">
                        <div class="d-flex">
                            <div class="toast-body"><strong>${title}</strong><br>${body}</div>
                            <button type="button" class="btn-close btn-close-white me-2 m-auto" data-bs-dismiss="toast"></button>
                        </div>
                    </div>
                `);
          $("#toastBox").append(el);
          new bootstrap.Toast(el[0], { delay: 10000 }).show();
        }

        function playAlertChime() {
          const chime = document.getElementById("alertChime");
          if (!(chime instanceof HTMLAudioElement)) {
            console.error("The alert chime audio element is unavailable.");
            return;
          }
          chime.currentTime = 0;
          chime.play().catch((error) => {
            console.warn("The alert chime could not be played.", error);
          });
        }

        function checkNotifications() {
          if (isStaffUser()) {
            if (currentUser.role === "Staff") {
              const lines = taskLines();
              if (lines.length)
                showToast(
                  "Needs your attention",
                  lines.map((l) => l[1]).join("<br>"),
                  true,
                );
            }
            return;
          }
          const flagsBefore = toastFlagCount();
          unseenUpdates().forEach(({ booking: b, type }) => {
            const what =
              b.service + (b.addons.length ? " + " + b.addons.join(", ") : "");
            if (type === "status" && !b.toasted) {
              b.toasted = true;
              const ok = b.status === "Accepted";
              const cancelled =
                (b.status === "Rejected" || b.status === "Cancelled") &&
                b.cancellationReason &&
                b.hasRefundProof;
              showToast(
                ok
                  ? "Booking Accepted"
                  : cancelled
                    ? "Booking Cancelled"
                    : b.status === "Cancelled"
                      ? "Booking Cancelled"
                      : "Booking Rejected",
                ok
                  ? `Good news! Staff accepted your request for ${what}.`
                  : cancelled
                    ? `Your ${esc(what)} booking was cancelled. <button class="btn btn-sm btn-light mt-2" type="button" onclick="viewCancellationDetails(${Number(b.id)})">View cancellation reason &amp; refund proof</button>`
                    : `Sorry, staff could not accept your request for ${esc(what)}. Please choose another service or call staff.`,
                ok,
              );
            }
            if (
              type === "payment" &&
              Number(b.collected || 0) > 0 &&
              !b.payToasted &&
              !b.hasRefundProof
            ) {
              b.payToasted = true;
              showToast(
                "Payment Verified",
                `A payment of ${peso(b.collected)} has been verified for ${what}. Remaining balance: ${peso(b.balance)}.`,
                true,
              );
            }
          });
          if (toastFlagCount() !== flagsBefore) syncToastFlags();
          updateNotifBadge();
        }

        // --- CUSTOMER: SEE STATUS ---
        window.viewCancellationDetails = function (id) {
          if (!currentUser || (!isGuest() && !isStaffUser())) return;
          const booking = bookings.find(
            (item) => Number(item.id) === Number(id),
          );
          if (
            !booking ||
            !booking.cancellationReason ||
            !booking.hasRefundProof
          ) {
            return;
          }
          $("#cancellationDetailsBooking").text(
            `${booking.service} · ${booking.appointmentDate || booking.date}`,
          );
          $("#cancellationDetailsReason").text(booking.cancellationReason);
          $("#cancellationDetailsProof")
            .attr(
              "src",
              `/api/bookings/${Number(booking.id)}/refund-proof?view=${Date.now()}`,
            )
            .attr("alt", `Refund receipt for ${booking.service}`);
          bootstrap.Modal.getOrCreateInstance(
            document.getElementById("cancellationDetailsModal"),
          ).show();
        };

        window.openMyBookings = function () {
          if (!requireLogin()) return;
          if (currentUser.role === "Guest") {
            showPane("bookings");
            return;
          }
          const list = $("#myBookingsList");
          list.empty();
          const mine = bookings.filter((b) => b.customer === currentUser.name);
          if (mine.length === 0) {
            list.html(
              '<p class="text-muted text-center m-0 py-3">You have no bookings yet. Click "Avail Service" on a treatment to start.</p>',
            );
          } else {
            mine.forEach((b) => {
              const addonText = b.addons.length
                ? `<div class="small text-muted">Add-ons: ${b.addons.join(", ")}</div>`
                : "";
              const cancellationAction =
                b.cancellationReason && b.hasRefundProof
                  ? `<button class="btn btn-sm btn-outline-danger mt-2" type="button" onclick="viewCancellationDetails(${Number(b.id)})"><i class="fa-solid fa-receipt me-1"></i>View cancellation details</button>`
                  : "";
              const statusLabel =
                b.status === "Cancelled" ||
                (b.status === "Rejected" && b.cancellationReason)
                  ? "Cancelled"
                  : b.status;
              list.append(`
                            <div class="p-3 border rounded-3 mb-2 d-flex justify-content-between align-items-center">
                                <div>
                                    <strong>${esc(b.service)}</strong>
                                    ${addonText}
                                    <small class="text-muted d-block">${bookingAppointmentText(b)}</small>
                                    ${cancellationAction}
                                </div>
                                <div class="text-end">
                                    <span class="badge ${statusBadgeClass(b.status)} rounded-pill px-3 py-2">${esc(statusLabel)}</span>
                                    ${
                                      b.cancellationReason && b.hasRefundProof
                                        ? '<div class="small text-danger fw-semibold mt-1">Refund proof recorded</div>'
                                        : b.paymentStatus === "for_verification"
                                        ? '<div class="small text-warning-emphasis fw-semibold mt-1">Receipt awaiting verification</div>'
                                        : Number(b.collected || 0) > 0
                                          ? `<div class="small text-success fw-semibold mt-1"><i class="fa-solid fa-circle-check me-1"></i>Verified ${peso(b.collected)} · Balance ${peso(b.balance)}</div>`
                                          : b.status === "Accepted"
                                            ? '<div class="small text-muted mt-1">Please pay the remaining balance at the salon</div>'
                                            : ""
                                    }
                                </div>
                            </div>
                        `);
            });
          }
          updateNotifBadge();
          new bootstrap.Modal(
            document.getElementById("myBookingsModal"),
          ).show();
        };

        // --- STAR RATING ---
        $("#starContainer .fa-star").on("click", function () {
          const val = $(this).data("value");
          $("#selectedRating").val(val);

          $("#starContainer .fa-star").each(function (idx) {
            if (idx < val) {
              $(this).removeClass("fa-regular").addClass("fa-solid text-pink");
            } else {
              $(this).removeClass("fa-solid text-pink").addClass("fa-regular");
            }
          });
        });

        $("#feedbackForm").on("submit", function (e) {
          e.preventDefault();
          if (!currentUser) {
            showAccountRequiredModal("feedback");
            return;
          }
          if (currentUser.role !== "Guest") {
            alert("Only customer accounts can submit feedback.");
            return;
          }
          const rating = parseInt($("#selectedRating").val());
          if (rating === 0) {
            alert("Please select a star rating before submitting.");
            return;
          }

          const newReview = {
            name: currentUser.name,
            station: $("#feedbackStation").val(),
            rating: rating,
            comment: $("#feedbackComment").val(),
          };

          const form = this;
          api("/api/reviews", { method: "POST", body: newReview })
            .then(({ review }) => {
              reviewsData.unshift(review);
              renderReviews();
              form.reset();
              $("#starContainer .fa-star")
                .removeClass("fa-solid text-pink")
                .addClass("fa-regular");
              alert("Thank you for your feedback!");
            })
            .catch((error) =>
              alert(
                error && error.message
                  ? error.message
                  : "Your feedback could not be sent.",
              ),
            );
        });

        function renderReviews() {
          const container = $("#reviewsList");
          container.empty();
          reviewsData.forEach((r) => {
            let starsHtml = "";
            for (let i = 1; i <= 5; i++) {
              starsHtml += `<i class="fa-${i <= r.rating ? "solid" : "regular"} fa-star text-pink"></i>`;
            }
            container.append(`
                        <div class="card border-0 shadow-sm p-3 rounded-4 bg-white">
                            <div class="d-flex justify-content-between align-items-center mb-2">
                                <div>
                                    <strong class="me-2">${esc(r.name)}</strong>
                                    <span class="badge bg-light text-dark border small">${esc(r.station)}</span>
                                </div>
                                <div>${starsHtml}</div>
                            </div>
                            <p class="m-0 text-muted small">"${esc(r.comment)}"</p>
                        </div>
                    `);
          });
        }

        // Show saved bookings on load
        updateAuthUI();
        renderBookingQueue();
        refreshWs();

        // Live updates: poll MySQL so staff and customers see each other's changes
        let pollBusy = false;
        async function pollBookings() {
          if (pollBusy || !currentUser || document.hidden) return;
          pollBusy = true;
          try {
            const oldIds = bookings.map((b) => b.id);
            const fresh = (await api("/api/bookings")).bookings;
            const unchanged = JSON.stringify(fresh) === JSON.stringify(bookings);
            const wasUnavailable = revenueDataStatus === "error";
            bookings = fresh;
            revenueDataStatus = "ready";
            revenueDataError = "";
            if (unchanged) {
              if (wasUnavailable && isOwner() && wsTab === "reports")
                refreshWs();
              return;
            }
            renderBookingQueue();
            refreshWs();
            updateNotifBadge();
            if (isStaffUser()) {
              bookings
                .filter((b) => b.status === "Pending" && !oldIds.includes(b.id))
                .forEach((b) => {
                  showToast(
                    "New Service Request",
                    `${esc(b.customer)} requested ${esc(b.service)}${b.addons.length ? " + " + esc(b.addons.join(", ")) : ""}. Review it in Notifications.`,
                    true,
                  );
                  playAlertChime();
                });
            } else {
              checkNotifications();
            }
          } catch (error) {
            if (isOwner() && revenueDataStatus !== "error") {
              revenueDataStatus = "error";
              revenueDataError =
                error && error.message
                  ? error.message
                  : "Revenue data could not be refreshed.";
              if (wsTab === "reports") refreshWs();
            }
          } finally {
            pollBusy = false;
          }
        }
        let deviceAlertPollBusy = false;
        async function pollStaffDeviceAlerts() {
          if (!isStaffUser() || document.hidden || deviceAlertPollBusy) return;
          deviceAlertPollBusy = true;
          const previousState =
            JSON.stringify(staffDeviceAlerts) + staffDeviceAlertsError;
          const previousAlertIds = new Set(
            staffDeviceAlerts.map((alert) => String(alert.id)),
          );
          let hasNewAlert = false;
          try {
            const { alerts } = await api("/api/staff/device-alerts");
            hasNewAlert = alerts.some(
              (alert) => !previousAlertIds.has(String(alert.id)),
            );
            staffDeviceAlerts = alerts;
            staffDeviceAlertsError = "";
          } catch (error) {
            staffDeviceAlertsError =
              error && error.message
                ? error.message
                : "Station alerts could not be refreshed.";
          } finally {
            deviceAlertPollBusy = false;
          }
          if (hasNewAlert) playAlertChime();
          const currentState =
            JSON.stringify(staffDeviceAlerts) + staffDeviceAlertsError;
          if (currentState !== previousState) {
            updateTaskBadge();
            if (wsTab === "notifs") renderWs();
          }
        }
        let dashboardStatePollBusy = false;
        async function pollDashboardState() {
          if (document.hidden || dashboardStatePollBusy) return;
          dashboardStatePollBusy = true;
          const previousStationState = serviceStationActive;
          const previousRequests = new Map(
            schedules.map((schedule) => [schedule.user, schedule.request]),
          );
          const previousScheduleState = JSON.stringify(
            schedules.map((schedule) => ({
              user: schedule.user,
              days: schedule.days,
              start: schedule.start,
              end: schedule.end,
              configured: schedule.configured,
              request: schedule.request,
            })),
          );
          try {
            const station = await api("/api/settings/station");
            serviceStationActive = Boolean(station.active);
            stationStatusLoaded = true;
            const staffy =
              currentUser &&
              (currentUser.role === "Owner" || currentUser.role === "Staff");
            if (staffy) await reloadSchedules();
            const scheduleStateChanged =
              previousScheduleState !==
              JSON.stringify(
                schedules.map((schedule) => ({
                  user: schedule.user,
                  days: schedule.days,
                  start: schedule.start,
                  end: schedule.end,
                  configured: schedule.configured,
                  request: schedule.request,
                })),
              );
            const stationStateChanged =
              previousStationState !== serviceStationActive;
            if (currentUser?.role === "Owner") {
              schedules.forEach((schedule) => {
                const previousRequest = previousRequests.get(schedule.user);
                if (
                  schedule.request?.status === "Unavailable" &&
                  (previousRequest?.id !== schedule.request.id ||
                    previousRequest?.status !== "Unavailable")
                ) {
                  showToast(
                    "Staff unavailable",
                    `${schedule.user} cannot work the requested schedule. Choose another schedule or staff member.`,
                    false,
                  );
                }
              });
            }
            if (
              (scheduleStateChanged &&
                ((currentUser?.role === "Staff" && wsTab === "schedules") ||
                  (currentUser?.role === "Owner" && wsTab === "staff"))) ||
              (stationStateChanged &&
                currentUser?.role === "Owner" &&
                wsTab === "notifs")
            ) {
              renderWs();
            }
            if (
              stationStateChanged &&
              $("#bookingPaymentModal").hasClass("show")
            ) {
              loadAppointmentAvailability(
                $("#bookingAppointmentDate").val(),
              );
            }
          } catch (error) {
            console.warn("Dashboard status refresh failed.", error);
          } finally {
            dashboardStatePollBusy = false;
          }
        }
        setInterval(pollBookings, 8000);
        setInterval(pollStaffDeviceAlerts, 3000);
        setInterval(pollDashboardState, 8000);
        setInterval(refreshBookingCountdowns, 30000);
        if (isGuest()) checkNotifications();
      });
