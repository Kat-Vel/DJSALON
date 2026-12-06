<?php
session_start();
header("Content-Type: text/html; charset=utf-8");
?>
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>DJ Salon - Luxury Salon</title>

    <!-- Bootstrap 5 CSS -->
    <link
      href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css"
      rel="stylesheet"
    />
    <!-- Font Awesome Icons -->
    <link
      rel="stylesheet"
      href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css"
    />
    <!-- Google Fonts -->
    <link
      href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&family=Playfair+Display:ital,wght@0,600;0,700;1,600&display=swap"
      rel="stylesheet"
    />
    <link rel="stylesheet" href="style.css" />
  </head>

  <body>
    <audio
      id="alertChime"
      src="https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3"
      preload="auto"
    ></audio>

    <!-- NAVIGATION BAR -->
    <nav class="navbar navbar-expand-xl fixed-top">
      <div class="container">
        <a class="navbar-brand fw-bold" href="#">
          <i class="fa-solid fa-scissors me-2 text-pink"></i>DJ
          <span>Salon</span>
        </a>

        <button
          class="navbar-toggler border-0 text-white"
          type="button"
          data-bs-toggle="collapse"
          data-bs-target="#navbarNav"
        >
          <i class="fa-solid fa-bars fs-3 text-pink"></i>
        </button>

        <div class="collapse navbar-collapse" id="navbarNav">
          <ul class="navbar-nav ms-auto align-items-xl-center">
            <li class="nav-item customer-only">
              <a class="nav-link active" href="#home">Home</a>
            </li>
            <li class="nav-item customer-only">
              <a class="nav-link" href="#services">Services</a>
            </li>
            <li class="nav-item customer-only">
              <a class="nav-link" href="#promotions">Offers</a>
            </li>
            <li class="nav-item customer-only">
              <a class="nav-link" href="#feedback">Reviews</a>
            </li>

            <li class="nav-item d-none" id="navMyBookingsBtn">
              <button
                class="btn btn-outline-light btn-sm rounded-pill px-3"
                onclick="openMyBookings()"
              >
                <i class="fa-solid fa-calendar-check me-1"></i> My Bookings
                <span
                  id="notifBadge"
                  class="badge bg-danger rounded-pill ms-1 d-none"
                  >0</span
                >
              </button>
            </li>

            <!-- ROLE NAVIGATION (Staff: 3 tools / Owner: Owner Hub) - built by JS -->
            <li class="nav-item d-none" id="roleNav">
              <div class="d-flex flex-wrap gap-2" id="roleNavBtns"></div>
            </li>

            <!-- AUTH CONTAINER -->
            <li
              class="nav-item d-flex align-items-center gap-2"
              id="authNavContainer"
            >
              <a class="btn btn-sm btn-outline-light rounded-pill px-3" href="login.php"><i class="fa-solid fa-user-lock me-1 text-pink"></i> Login</a>
            </li>
          </ul>
        </div>
      </div>
    </nav>

    <!-- APP SHELL: sidebar + top bar (logged-in users) -->
    <div id="appShell" class="d-none">
      <aside id="sideBar">
        <div class="side-brand">
          <i class="fa-solid fa-scissors me-2 text-pink"></i>DJ
          <span>Salon</span>
        </div>
        <small class="text-white-50 d-block mb-1" id="sideTitle"
          >My DJ Salon</small
        >
        <nav id="sideNav" class="mt-3 flex-grow-1"></nav>
        <div class="side-user" id="sideUser"></div>
      </aside>
      <header id="topbar">
        <div class="d-flex align-items-center gap-2">
          <button
            class="btn btn-sm d-lg-none"
            onclick="$('#sideBar').toggleClass('open')"
          >
            <i class="fa-solid fa-bars"></i>
          </button>
          <small class="text-muted">My DJ Salon</small
          ><small class="text-muted">&rsaquo;</small
          ><small class="fw-semibold" id="tbTitle">Overview</small>
        </div>
        <div class="d-flex align-items-center gap-3">
          <div class="customer-notification-anchor">
            <button
              class="icon-btn"
              id="customerNotificationToggle"
              type="button"
              onclick="bellGo()"
              title="Notifications"
              aria-label="Notifications"
              aria-controls="customerNotificationPopover"
              aria-expanded="false"
            >
              <i class="fa-solid fa-bell" aria-hidden="true"></i>
              <span id="tbBadge" class="badge rounded-pill bg-danger d-none"
                >0</span
              >
            </button>
            <div
              class="customer-notification-popover"
              id="customerNotificationPopover"
              role="region"
              aria-labelledby="customerNotificationTitle"
              hidden
            >
              <div class="customer-notification-popover-header">
                <div>
                  <h6 id="customerNotificationTitle">Your updates</h6>
                  <small id="customerNotificationCount">0 new</small>
                </div>
                <button
                  class="customer-notification-close"
                  type="button"
                  onclick="closeCustomerNotifications()"
                  aria-label="Close notifications"
                >
                  <i class="fa-solid fa-xmark" aria-hidden="true"></i>
                </button>
              </div>
              <div
                class="customer-notification-list"
                id="customerNotificationList"
              ></div>
            </div>
          </div>
          <div class="user-chip">
            <span class="avatar" id="tbAvatar">C</span>
            <div class="lh-sm">
              <div class="small fw-semibold" id="tbName"></div>
              <small class="text-muted" id="tbRole"></small>
            </div>
          </div>
        </div>
      </header>
    </div>

    <!-- CUSTOMER PANES -->
    <section id="custOverview" class="cp customer-dashboard">
      <div class="container">
        <div class="pg-head customer-dashboard-head">
          <div class="customer-welcome-copy">
            <span class="eyebrow">Your DJ Salon</span>
            <h2 class="m-0" id="custWelcome">Welcome.</h2>
            <p>
              Your next salon visit starts here. Explore services, check your
              bookings, or catch up on updates.
            </p>
          </div>
          <button
            class="btn btn-pink customer-primary-action"
            type="button"
            onclick="showPane('services')"
          >
            Explore services
            <i class="fa-solid fa-arrow-right ms-2" aria-hidden="true"></i>
          </button>
        </div>
        <div class="stat-strip customer-stats mb-4">
          <div>
            <div class="kpi-ic"><i class="fa-solid fa-calendar-check"></i></div>
            <div>
              <span class="customer-stat-label">My bookings</span>
              <div class="customer-stat-value fw-bold lh-sm" id="ovBookings">0</div>
            </div>
          </div>
          <div>
            <div class="kpi-ic"><i class="fa-solid fa-wallet"></i></div>
            <div>
              <span class="customer-stat-label">Payments</span>
              <div class="customer-stat-value fw-bold lh-sm" id="ovPays">0</div>
            </div>
          </div>
        </div>
        <div class="row g-4 customer-dashboard-layout">
          <div class="col-lg-8">
            <div class="customer-section-heading">
              <h5 class="font-heading mb-1">Make yourself at home</h5>
              <p>Everything you need for your next visit, in one place.</p>
            </div>
            <div class="customer-action-grid">
              <button
                class="customer-action-card"
                type="button"
                onclick="showPane('bookings')"
              >
                <span class="customer-action-icon" aria-hidden="true">
                  <i class="fa-solid fa-calendar-check"></i>
                </span>
                <span class="customer-action-content">
                  <span class="customer-action-title">My bookings</span>
                  <span class="customer-action-copy"
                    >Check requests, appointments, and receipts.</span
                  >
                  <span class="customer-action-link">View bookings</span>
                </span>
                <i class="fa-solid fa-arrow-right customer-action-arrow" aria-hidden="true"></i>
              </button>
              <button
                class="customer-action-card"
                type="button"
                onclick="showPane('services')"
              >
                <span class="customer-action-icon" aria-hidden="true">
                  <i class="fa-solid fa-scissors"></i>
                </span>
                <span class="customer-action-content">
                  <span class="customer-action-title">Signature services</span>
                  <span class="customer-action-copy"
                    >Find a treatment that feels right for you.</span
                  >
                  <span class="customer-action-link">Browse services</span>
                </span>
                <i class="fa-solid fa-arrow-right customer-action-arrow" aria-hidden="true"></i>
              </button>
              <button
                class="customer-action-card"
                type="button"
                onclick="showPane('feedback')"
              >
                <span class="customer-action-icon" aria-hidden="true">
                  <i class="fa-solid fa-star"></i>
                </span>
                <span class="customer-action-content">
                  <span class="customer-action-title">Guest feedback</span>
                  <span class="customer-action-copy"
                    >Share a note about a completed visit.</span
                  >
                  <span class="customer-action-link">Leave feedback</span>
                </span>
                <i class="fa-solid fa-arrow-right customer-action-arrow" aria-hidden="true"></i>
              </button>
            </div>
          </div>
          <div class="col-lg-4">
            <div class="customer-offer-card">
              <span class="customer-offer-label">A little something for you</span>
              <span class="badge rounded-pill">Limited offer</span>
              <h5 class="font-heading" id="ovOfferTitle"></h5>
              <p>Take a look at what’s on offer for your next visit.</p>
              <button
                class="btn btn-outline-pink btn-sm mt-1"
                type="button"
                onclick="showPane('offers')"
              >
                View offer
                <i class="fa-solid fa-arrow-right ms-1" aria-hidden="true"></i>
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <section id="custBookings" class="cp">
      <div class="container">
        <div class="pg-head">
          <div>
            <span class="eyebrow">My Bookings</span>
            <h2 class="m-0">My Bookings</h2>
            <p>
              Track your requests, appointments, updates, and payment receipts.
            </p>
          </div>
          <button class="btn btn-pink" onclick="showPane('services')">
            Explore Services
          </button>
        </div>
        <div class="row g-4">
          <div class="col-12">
            <div class="ws-card mb-3">
              <h6 class="fw-bold mb-3">Service requests</h6>
              <div id="cbPills" class="d-flex flex-wrap gap-2 mb-3"></div>
              <div id="cbList" class="d-flex flex-column gap-2"></div>
            </div>
            <div class="ws-card" id="customerPaymentsCard">
              <h6 class="fw-bold mb-1">My Payments &amp; Receipts</h6>
              <p class="small text-muted">
                Accepted &amp; unpaid: “Please pay at the counter”. Once paid,
                your payment amount and receipt will appear here.
              </p>
              <div id="cbPays"></div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- STAFF / OWNER WORKSPACE (rendered by JS, hidden for customers) -->
    <section id="workspace" class="d-none py-4">
      <div class="container" id="wsBody"></div>
    </section>

    <!-- HERO SECTION -->
    <section id="home" class="hero customer-only">
      <div class="container">
        <div class="row align-items-center">
          <div class="col-lg-7">
            <div class="hero-badge">
              <i class="fa-solid fa-sparkles text-pink"></i> DJ Salon
            </div>
            <h1>Elevate Your Beauty Experience at DJ Salon</h1>
            <p class="lead mt-3 text-white-50 fs-5">
              Experience luxury salon treatments and customize add-ons to make
              your visit special.
            </p>
            <div class="d-flex gap-3 justify-content-start mt-4 pt-2 flex-wrap">
              <a href="#services" class="btn btn-pink">Explore Services</a>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- PROMOTIONAL CONTENT SECTION -->
    <section id="promotions" class="py-5 customer-only">
      <div class="container">
        <div
          class="promo-card d-flex justify-content-between align-items-center flex-wrap gap-4"
          id="promoContainer"
        >
          <div style="z-index: 2">
            <span
              class="badge text-white fw-bold px-3 py-2 rounded-pill mb-3"
              style="background: var(--brand-pink-dark)"
              >Limited Offer</span
            >
            <h2 class="fw-bold m-0 text-white" id="promoTitle">
              Rose Gold Pamper Package - 20% Off!
            </h2>
            <p class="mt-2 text-white-50 m-0 fs-6" id="promoDesc">
              Includes a haircut, luxury scalp massage, and pink gel manicure.
            </p>
          </div>
          <button
            class="btn btn-pink rounded-pill px-4 py-3 fw-bold"
            style="z-index: 2"
            onclick="showPane('services')"
          >
            Explore the Offer
          </button>
          <div class="offer-pct">20%</div>
        </div>
        <div class="row g-3 mt-1 app-only">
          <div class="col-lg-8">
            <div class="ws-card h-100">
              <h6 class="fw-bold mb-3">Included in your package</h6>
              <div class="row g-3 text-center">
                <div class="col-4">
                  <div class="kpi-ic mx-auto mb-2">
                    <i class="fa-solid fa-scissors"></i>
                  </div>
                  <small class="fw-semibold">Haircut</small>
                </div>
                <div class="col-4">
                  <div class="kpi-ic mx-auto mb-2">
                    <i class="fa-solid fa-spa"></i>
                  </div>
                  <small class="fw-semibold">Luxury scalp massage</small>
                </div>
                <div class="col-4">
                  <div class="kpi-ic mx-auto mb-2">
                    <i class="fa-solid fa-hand-sparkles"></i>
                  </div>
                  <small class="fw-semibold">Pink gel manicure</small>
                </div>
              </div>
            </div>
          </div>
          <div class="col-lg-4">
            <div class="pink-card h-100">
              <h5 class="font-heading">Make it yours.</h5>
              <p class="small text-muted">
                Choose your treatments and add-ons to make your visit special.
              </p>
              <button class="btn btn-pink btn-sm" onclick="showPane('services')">
                View Services
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- SERVICES & ADD-ONS SECTION -->
    <section id="services" class="py-5 customer-only">
      <div class="container py-2">
        <div
          class="d-flex justify-content-between align-items-end mb-4 flex-wrap gap-2"
        >
          <div>
            <span class="text-uppercase fw-bold text-pink small tracking-wider"
              >Curated Treatments</span
            >
            <h2 class="fw-bold m-0">Our Signature Services</h2>
          </div>
        </div>

        <div class="row g-4" id="servicesGrid">
          <!-- Rendered dynamically -->
        </div>
        <div class="row g-3 mt-3 app-only">
          <div class="col-md-7">
            <div class="pink-card h-100">
              <h5 class="font-heading">Make it your own.</h5>
              <p class="small text-muted mb-0">
                Want a little more pampering? Select “Request Add-on” on a
                treatment to pair it with another signature service.
              </p>
            </div>
          </div>
          <div class="col-md-5">
            <div class="ws-card h-100">
              <h6 class="fw-bold">My Bookings</h6>
              <p class="small text-muted">
                Check pending, accepted or rejected requests and your paid
                receipts.
              </p>
              <button
                class="btn btn-outline-pink btn-sm"
                onclick="showPane('bookings')"
              >
                View My Bookings
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- CUSTOMER FEEDBACK & RATING MODULE -->
    <section id="feedback" class="py-5 bg-white border-top customer-only">
      <div class="container py-3">
        <div class="row justify-content-center">
          <div class="col-lg-8">
            <div class="text-center mb-5">
              <span class="text-uppercase fw-bold text-pink small"
                >Guest Satisfaction</span
              >
              <h2 class="fw-bold">Tell Us About Your DJ Salon Experience</h2>
              <p class="text-muted">
                Rate your completed service to help our team maintain
                supreme quality standards.
              </p>
            </div>

            <div
              class="card border-0 shadow-sm p-4 p-md-5 rounded-4"
              style="background: var(--brand-soft-bg)"
            >
              <form id="feedbackForm">
                <div class="mb-4 text-center">
                  <label class="form-label fw-bold d-block mb-3"
                    >Rate Your Service Quality</label
                  >
                  <div
                    class="star-rating fs-1 d-inline-flex gap-3"
                    id="starContainer"
                  >
                    <i class="fa-regular fa-star" data-value="1"></i>
                    <i class="fa-regular fa-star" data-value="2"></i>
                    <i class="fa-regular fa-star" data-value="3"></i>
                    <i class="fa-regular fa-star" data-value="4"></i>
                    <i class="fa-regular fa-star" data-value="5"></i>
                  </div>
                  <input type="hidden" id="selectedRating" value="0" />
                </div>

                <div class="row g-3">
                  <div class="col-md-6">
                    <label class="form-label fw-semibold">Station ID</label>
                    <select class="form-select" id="feedbackStation" required>
                      <option value="Station 01">
                        Station 01 (Styling Chair A)
                      </option>
                      <option value="Station 02">
                        Station 02 (Styling Chair B)
                      </option>
                      <option value="Station 03">
                        Station 03 (Wash Basin Unit)
                      </option>
                    </select>
                  </div>
                  <div class="col-md-6">
                    <label class="form-label fw-semibold"
                      >Your Name (Optional)</label
                    >
                    <input
                      type="text"
                      class="form-control"
                      id="feedbackName"
                      placeholder="Jane Doe"
                    />
                  </div>
                  <div class="col-12">
                    <label class="form-label fw-semibold">Written Review</label>
                    <textarea
                      class="form-control"
                      id="feedbackComment"
                      rows="3"
                      placeholder="How was your stylist's response time and service quality?"
                      required
                    ></textarea>
                  </div>
                  <div class="col-12 pt-2">
                    <button
                      type="submit"
                      class="btn btn-pink w-100 rounded-pill py-3 fw-bold"
                    >
                      Submit Guest Feedback
                    </button>
                  </div>
                </div>
              </form>
            </div>

            <div class="mt-5">
              <h5 class="fw-bold mb-3">
                <i class="fa-solid fa-heart me-2 text-pink"></i>Recent Guest
                Reviews
              </h5>
              <div id="reviewsList" class="d-flex flex-column gap-3">
                <!-- Injected by JS -->
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- FOOTER -->
    <footer
      class="bg-dark text-white py-4 text-center border-top border-secondary"
    >
      <div class="container">
        <p class="m-0 text-white-50">
          © 2026 DJ Salon Management System.
        </p>
      </div>
    </footer>

    <!-- STAFF DASHBOARD (OFFCANVAS - HIDDEN & PROTECTED) -->
    <div
      class="offcanvas offcanvas-end"
      tabindex="-1"
      id="staffDashboard"
      style="
        width: min(720px, 100%);
        border-left: 1px solid rgba(232, 130, 153, 0.3);
      "
    >
      <div class="offcanvas-header bg-dark text-white">
        <h5 class="offcanvas-title fw-bold font-heading">
          <i class="fa-solid fa-chart-line me-2 text-pink"></i>Request Queue
          &amp; Payments
        </h5>
        <button
          type="button"
          class="btn-close btn-close-white"
          data-bs-dismiss="offcanvas"
        ></button>
      </div>
      <div class="offcanvas-body bg-light">
        <div id="paymentSummary" class="row g-2 mb-4"></div>

        <div class="d-flex justify-content-between align-items-center mb-3">
          <h6 class="fw-bold text-uppercase text-muted mb-0">Service Requests</h6>
          <button class="btn btn-sm btn-pink" type="button" onclick="openWalkInBooking()">
            <i class="fa-solid fa-plus me-1"></i>New Walk-In
          </button>
        </div>
        <div id="bookingQueue" class="d-flex flex-column gap-3 mb-4">
          <div class="text-center py-4 bg-white rounded-4 shadow-sm text-muted">
            No service requests yet.
          </div>
        </div>
      </div>
    </div>

    <!-- NOTIFICATION TOASTS -->
    <div
      class="toast-container position-fixed top-0 end-0 p-3"
      style="z-index: 2000; margin-top: 70px"
      id="toastBox"
    ></div>

    <!-- ACCOUNT REQUIRED -->
    <div class="modal fade" id="accountRequiredModal" tabindex="-1" aria-labelledby="accountRequiredTitle" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered account-required-dialog">
        <div class="modal-content border-0 rounded-4">
          <div class="modal-header border-0 pb-0">
            <button type="button" class="btn-close ms-auto" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body text-center px-4 px-md-5 pt-1 pb-2">
            <div class="account-required-icon mx-auto mb-3" aria-hidden="true">
              <i class="fa-regular fa-calendar-check"></i>
            </div>
            <span class="text-uppercase text-pink small fw-bold" id="accountRequiredEyebrow">Your salon visit starts here</span>
            <h4 class="font-heading fw-bold mt-2 mb-2" id="accountRequiredTitle">Sign in to book</h4>
            <p class="text-muted mb-0" id="accountRequiredDescription">Create a customer account or sign in to choose your service and appointment time.</p>
          </div>
          <div class="modal-footer border-0 px-4 px-md-5 pt-3 pb-4 flex-column">
            <a class="btn btn-pink rounded-pill fw-bold w-100" href="register.php">Create an account</a>
            <a class="btn btn-outline-pink rounded-pill w-100" href="login.php">I already have an account · Sign in</a>
          </div>
        </div>
      </div>
    </div>

    <!-- SERVICE STATION DEACTIVATION CONFIRMATION -->
    <div class="modal fade" id="stationDeactivateModal" tabindex="-1" aria-labelledby="stationDeactivateTitle" aria-describedby="stationDeactivateDescription" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered modal-sm">
        <div class="modal-content border-0 rounded-4 service-delete-modal">
          <div class="modal-body text-center p-4">
            <div class="service-delete-icon" aria-hidden="true">
              <i class="fa-solid fa-power-off"></i>
            </div>
            <h5 class="fw-bold font-heading mb-2" id="stationDeactivateTitle">Deactivate the service station?</h5>
            <p class="small text-muted mb-3" id="stationDeactivateDescription">
              New appointments and service assignments will be blocked until the station is active again.
            </p>
            <div class="service-delete-note small text-start mb-4">
              <i class="fa-solid fa-circle-info text-pink me-1" aria-hidden="true"></i>
              You can reactivate the station from the dashboard at any time.
            </div>
            <div class="d-flex gap-2">
              <button type="button" class="btn btn-outline-secondary flex-fill rounded-pill" id="cancelStationDeactivationButton" data-bs-dismiss="modal">
                Cancel
              </button>
              <button type="button" class="btn btn-danger flex-fill rounded-pill fw-semibold" id="confirmStationDeactivationButton" onclick="confirmStationDeactivation()">
                Deactivate station
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- ONLINE BOOKING PAYMENT -->
    <div class="modal fade" id="bookingPaymentModal" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable booking-modal-dialog">
        <div class="modal-content border-0 rounded-4 booking-modal-content">
          <form id="bookingPaymentForm">
              <div class="modal-header booking-modal-header">
                <div>
                  <h5 class="modal-title fw-bold font-heading">
                    <i class="fa-solid fa-credit-card me-2 text-pink"></i>20% Downpayment
                  </h5>
                  <div class="small text-muted">Choose your appointment and submit payment proof.</div>
                </div>
              <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
            </div>
              <div class="modal-body booking-modal-body">
                <section class="booking-section" aria-labelledby="selectedServicesHeading">
                  <div class="booking-section-heading">
                    <span class="booking-section-icon"><i class="fa-solid fa-scissors"></i></span>
                    <div>
                      <h6 id="selectedServicesHeading">Selected services</h6>
                      <p>Review your services and total.</p>
                    </div>
                  </div>
                  <div id="bookingPaymentItems" class="booking-service-list"></div>
                  <div class="input-group input-group-sm booking-add-service">
                    <select id="checkoutAddService" class="form-select" aria-label="Add another service"></select>
                    <button class="btn btn-outline-pink" type="button" onclick="addCheckoutService()">Add another service</button>
                  </div>
                </section>

                <section class="booking-section" aria-labelledby="appointmentScheduleHeading">
                  <div class="booking-section-heading">
                    <span class="booking-section-icon"><i class="fa-regular fa-calendar-check"></i></span>
                    <div>
                      <h6 id="appointmentScheduleHeading">Appointment schedule</h6>
                      <p>Hourly times follow the salon's saved staff schedule and current bookings.</p>
                    </div>
                  </div>
                  <div class="booking-field-grid">
                    <div>
                      <label for="bookingAppointmentDate" class="form-label fw-semibold">Appointment date</label>
                      <input class="form-control" id="bookingAppointmentDate" type="date" required>
                    </div>
                    <div>
                      <label for="bookingAppointmentTime" class="form-label fw-semibold">Preferred time</label>
                      <select class="form-select" id="bookingAppointmentTime" required disabled>
                        <option value="">Select a date first</option>
                      </select>
                    </div>
                  </div>
                  <div id="bookingScheduleMessage" class="small text-muted mt-2" role="status" aria-live="polite"></div>
                </section>

                <section class="booking-section" aria-labelledby="bookingCouponHeading">
                  <div class="booking-section-heading">
                    <span class="booking-section-icon"><i class="fa-solid fa-tags"></i></span>
                    <div>
                      <h6 id="bookingCouponHeading">Offers and coupons</h6>
                      <p>Choose one active offer to apply its discount to this booking.</p>
                    </div>
                  </div>
                  <label for="bookingCouponSelect" class="form-label fw-semibold">Available offer</label>
                  <select class="form-select" id="bookingCouponSelect">
                    <option value="">Loading available offers...</option>
                  </select>
                  <div id="bookingCouponMessage" class="small text-muted mt-2" role="status" aria-live="polite"></div>
                </section>

                <section class="booking-section" aria-labelledby="paymentSummaryHeading">
                  <div class="booking-section-heading">
                    <span class="booking-section-icon"><i class="fa-solid fa-receipt"></i></span>
                    <div>
                      <h6 id="paymentSummaryHeading">Payment summary</h6>
                      <p>Your discount, 20% downpayment, and remaining balance are calculated automatically.</p>
                    </div>
                  </div>
                  <div class="booking-payment-summary">
                    <div><span>Original total</span><strong id="bookingOriginalTotal">₱0.00</strong></div>
                    <div><span id="bookingDiscountLabel">Discount (0%)</span><strong id="bookingDiscountAmount">−₱0.00</strong></div>
                    <div><span>Final total</span><strong id="bookingBillTotal">₱0.00</strong></div>
                    <div class="booking-downpayment-row"><span>Required downpayment (20%)</span><strong id="bookingDownpayment">₱0.00</strong></div>
                    <div><span>Remaining balance (80%)</span><strong id="bookingBalance">₱0.00</strong></div>
                  </div>
                </section>

                <section class="booking-section" aria-labelledby="paymentProofHeading">
                  <div class="booking-section-heading">
                    <span class="booking-section-icon"><i class="fa-solid fa-wallet"></i></span>
                    <div>
                      <h6 id="paymentProofHeading">Payment and proof</h6>
                      <p>Upload the receipt for your 20% downpayment.</p>
                    </div>
                  </div>
                  <div class="booking-field-grid">
                    <div>
                      <label for="bookingPaymentMethod" class="form-label fw-semibold">Payment method</label>
                      <select class="form-select" id="bookingPaymentMethod" required>
                        <option value="GCash">GCash</option>
                        <option value="Maya">Maya</option>
                        <option value="Bank">Bank transfer</option>
                      </select>
                    </div>
                    <div>
                      <label for="bookingReferenceNo" class="form-label fw-semibold">Reference number <span class="text-muted fw-normal">(optional)</span></label>
                      <input class="form-control" id="bookingReferenceNo" maxlength="100" autocomplete="off">
                    </div>
                  </div>
                  <div class="alert alert-light border booking-payment-details mb-3">
                    <div class="fw-semibold small mb-1">Salon payment details</div>
                    <div id="salonPaymentDetails" class="small text-muted">
                      <div>GCash mobile number: <strong id="salonGcashMobileNumber">Loading…</strong></div>
                      <div>GCash account name: <strong id="salonGcashAccountName">Loading…</strong></div>
                      <div class="mt-2">Payment instructions:</div>
                      <div id="salonPaymentInstructions"></div>
                    </div>
                  </div>
                  <label for="bookingReceiptFile" class="form-label fw-semibold">Proof of payment</label>
                  <p class="small text-muted mb-2">The uploaded image must clearly show the payment amount. Staff will manually review the receipt.</p>
                  <label class="booking-upload-box" for="bookingReceiptFile">
                    <i class="fa-solid fa-cloud-arrow-up text-pink"></i>
                    <span><strong>Choose a receipt image</strong><small>JPEG, JPG, PNG, or WebP · maximum 5 MB</small></span>
                  </label>
                  <input class="visually-hidden" id="bookingReceiptFile" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/jpg,image/png,image/webp">
                  <div id="bookingReceiptFilename" class="small text-muted mt-2" aria-live="polite"></div>
                  <div id="bookingReceiptOcrStatus" class="small mt-1" role="status" aria-live="polite"></div>
                  <img id="bookingReceiptPreview" class="d-none img-fluid rounded-3 border mt-2" alt="Receipt preview" style="max-height:240px">
                  <div class="form-check mt-3">
                    <input class="form-check-input" id="bookingReceiptAmountVisible" type="checkbox" name="amountVisible" value="true" required>
                    <label class="form-check-label small" for="bookingReceiptAmountVisible">I confirm the payment amount is clearly visible in this image. Staff will verify the receipt manually.</label>
                  </div>
                </section>
                <div id="bookingPaymentValidation" class="booking-validation-list small" role="status" aria-live="polite"></div>
                <div id="bookingPaymentError" class="small text-danger mt-2" role="alert"></div>
              </div>
              <div class="modal-footer booking-modal-footer">
                <button type="button" class="btn btn-outline-secondary rounded-pill" data-bs-dismiss="modal">Cancel</button>
                <button type="submit" class="btn btn-pink rounded-pill fw-bold" id="submitOnlineBooking" disabled>
                  Submit booking &amp; receipt
                </button>
              </div>
          </form>
        </div>
      </div>
    </div>

    <!-- WALK-IN BOOKING -->
    <div class="modal fade" id="walkInModal" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 rounded-4">
          <div class="modal-header">
            <h5 class="modal-title fw-bold font-heading"><i class="fa-solid fa-store me-2 text-pink"></i>New Walk-In Booking</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <label class="form-label fw-semibold" for="walkInCustomer">Customer name</label>
            <input id="walkInCustomer" class="form-control mb-3" maxlength="120" required>
            <label class="form-label fw-semibold" for="walkInService">Service</label>
            <select id="walkInService" class="form-select mb-3" required></select>
            <label class="form-label fw-semibold">Add-ons</label>
            <div id="walkInAddons" class="d-flex flex-column gap-2"></div>
            <div id="walkInError" class="small text-danger mt-2" role="alert"></div>
          </div>
          <div class="modal-footer border-0">
            <button class="btn btn-pink rounded-pill fw-bold" type="button" onclick="submitWalkInBooking()">Create walk-in</button>
          </div>
        </div>
      </div>
    </div>

    <!-- RECEIPT REVIEW -->
    <div class="modal fade" id="receiptReviewModal" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
        <div class="modal-content border-0 rounded-4">
          <div class="modal-header">
            <h5 class="modal-title fw-bold font-heading"><i class="fa-solid fa-receipt me-2 text-pink"></i><span id="receiptReviewTitle">Receipt Verification</span></h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal"></button>
          </div>
          <div class="modal-body">
            <div id="receiptReviewDetails" class="small mb-3"></div>
            <div id="paymentReceiptHistory"></div>
          </div>
          <div class="modal-footer border-0">
            <button type="button" class="btn btn-outline-secondary rounded-pill" data-bs-dismiss="modal">Close</button>
            <button type="button" class="btn btn-pink rounded-pill fw-bold" id="printReceiptButton" onclick="printPaymentReceipt()">Print Receipt</button>
            <button type="button" class="btn btn-pink rounded-pill fw-bold" id="verifyReceiptButton">Verify payment</button>
          </div>
        </div>
      </div>
    </div>

    <!-- COLLECT BALANCE -->
    <div class="modal fade" id="collectPaymentModal" tabindex="-1" aria-labelledby="collectPaymentTitle" aria-hidden="true" data-bs-backdrop="static" data-bs-keyboard="false">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 rounded-4">
          <div class="modal-header">
            <h5 class="modal-title fw-bold font-heading" id="collectPaymentTitle"><i class="fa-solid fa-credit-card me-2 text-pink"></i>Collect Balance</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body" id="collectPaymentBody"></div>
          <div class="modal-footer border-0">
            <button type="button" class="btn btn-outline-secondary rounded-pill" onclick="cancelPayment()">Cancel</button>
            <button type="button" class="btn btn-pink rounded-pill fw-bold" id="confirmPaymentButton" onclick="confirmPayment()">Confirm Payment</button>
          </div>
        </div>
      </div>
    </div>

    <!-- ADD-ON PICKER MODAL -->
    <div class="modal fade" id="addonModal" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 rounded-4">
          <div class="modal-header">
            <h5 class="modal-title fw-bold font-heading">
              <i class="fa-solid fa-plus-circle me-2 text-pink"></i>Choose Your
              Add-ons
            </h5>
            <button
              type="button"
              class="btn-close"
              data-bs-dismiss="modal"
            ></button>
          </div>
          <div class="modal-body">
            <p class="text-muted small mb-3" id="addonFor"></p>
            <div class="addon-validation-error d-none mb-3" id="addonValidationError" role="alert" aria-live="assertive"></div>
            <div id="addonOptions" class="d-flex flex-column gap-2"></div>
          </div>
          <div class="modal-footer border-0">
            <button
              type="button"
              class="btn btn-pink w-100 rounded-pill"
              onclick="confirmAddon()"
            >
              Send Add-on Request
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- MY BOOKINGS MODAL (CUSTOMER) -->
    <div class="modal fade" id="myBookingsModal" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 rounded-4">
          <div class="modal-header">
            <h5 class="modal-title fw-bold font-heading">
              <i class="fa-solid fa-calendar-check me-2 text-pink"></i>My
              Bookings
            </h5>
            <button
              type="button"
              class="btn-close"
              data-bs-dismiss="modal"
            ></button>
          </div>
          <div class="modal-body" id="myBookingsList"></div>
        </div>
      </div>
    </div>

    <!-- STAFF: CANCEL BOOKING -->
    <div class="modal fade" id="bookingCancellationModal" tabindex="-1" aria-labelledby="bookingCancellationTitle" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered modal-dialog-scrollable">
        <form class="modal-content border-0 rounded-4" id="bookingCancellationForm" method="post" enctype="multipart/form-data">
            <div class="modal-header border-0 pb-0">
              <div>
                <h5 class="modal-title fw-bold font-heading" id="bookingCancellationTitle">
                  <i class="fa-solid fa-ban me-2 text-danger"></i>Cancel Booking
                </h5>
                <small class="text-muted">Record why the booking is cancelled and attach proof of the customer refund.</small>
              </div>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
            </div>
            <div class="modal-body pt-3">
              <label class="form-label fw-semibold" for="bookingCancellationReason">Reason for cancellation</label>
              <textarea class="form-control mb-3" id="bookingCancellationReason" name="cancellationReason" rows="3" maxlength="1000" required></textarea>

              <label class="form-label fw-semibold" for="bookingRefundProof">Refund receipt image</label>
              <input class="form-control" id="bookingRefundProof" name="refundProof" type="file" accept="image/jpeg,image/png,image/webp" required onchange="previewRefundProof(this)">
              <small class="form-text text-muted d-block mt-1">JPEG, PNG, or WebP; maximum 5 MB.</small>
              <img id="bookingRefundPreview" class="payment-proof-image d-none mt-3" alt="Preview of the refund receipt image">
              <div class="small text-danger mt-3" id="bookingCancellationError" role="alert" aria-live="polite"></div>
            </div>
            <div class="modal-footer border-0 pt-0">
              <button type="button" class="btn btn-outline-secondary rounded-pill" data-bs-dismiss="modal">Back</button>
              <button type="submit" class="btn btn-danger rounded-pill fw-bold" id="submitBookingCancellation">
                <i class="fa-solid fa-ban me-1"></i>Confirm cancellation
              </button>
            </div>
        </form>
      </div>
    </div>

    <!-- CUSTOMER: CANCELLATION DETAILS -->
    <div class="modal fade" id="cancellationDetailsModal" tabindex="-1" aria-labelledby="cancellationDetailsTitle" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
        <div class="modal-content border-0 rounded-4">
          <div class="modal-header">
            <h5 class="modal-title fw-bold font-heading" id="cancellationDetailsTitle">
              <i class="fa-solid fa-circle-info me-2 text-pink"></i>Cancellation Details
            </h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body">
            <p class="small text-muted mb-3" id="cancellationDetailsBooking"></p>
            <div class="mb-3">
              <strong>Reason</strong>
              <p class="mb-0 mt-1" id="cancellationDetailsReason"></p>
            </div>
            <div>
              <strong>Refund receipt</strong>
              <img id="cancellationDetailsProof" class="payment-proof-image mt-2" alt="Refund receipt uploaded by salon staff">
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- OWNER: ADD ACCOUNT -->
    <div class="modal fade" id="addAccountModal" tabindex="-1" aria-labelledby="addAccountTitle" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered">
        <div class="modal-content border-0 rounded-4">
          <form id="addAccountForm" onsubmit="addAccount(event)">
            <div class="modal-header border-0 pb-0">
              <div>
                <h5 class="modal-title fw-bold font-heading" id="addAccountTitle">
                  <i class="fa-solid fa-user-plus me-2 text-pink"></i>Add Account
                </h5>
                <small class="text-muted">Create a staff or customer login.</small>
              </div>
              <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
            </div>
            <div class="modal-body pt-3">
              <label class="form-label fw-semibold" for="addAccountName">Full name</label>
              <input class="form-control mb-3" id="addAccountName" name="name" type="text" maxlength="120" autocomplete="name" required>

              <label class="form-label fw-semibold" for="addAccountUsername">Username</label>
              <input class="form-control mb-3" id="addAccountUsername" name="username" type="text" maxlength="64" autocomplete="username" required>

              <label class="form-label fw-semibold" for="addAccountPassword">Password</label>
              <input class="form-control mb-1" id="addAccountPassword" name="password" type="password" minlength="8" maxlength="128" autocomplete="new-password" aria-describedby="addAccountPasswordHelp" required>
              <small class="form-text text-muted d-block mb-3" id="addAccountPasswordHelp">Use at least 8 characters.</small>

              <label class="form-label fw-semibold" for="addAccountRole">Account type</label>
              <select class="form-select" id="addAccountRole" name="role" required>
                <option value="Staff">Staff</option>
                <option value="Customer">Customer</option>
              </select>
              <div class="small text-danger mt-3" id="addAccountError" role="alert" aria-live="polite"></div>
            </div>
            <div class="modal-footer border-0 pt-0">
              <button type="button" class="btn btn-outline-secondary rounded-pill" data-bs-dismiss="modal">Cancel</button>
              <button type="submit" class="btn btn-pink rounded-pill fw-bold" id="submitAddAccount">
                <i class="fa-solid fa-user-plus me-1"></i>Create account
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>

    <!-- SERVICE EDITOR -->
    <div class="modal fade" id="editServiceModal" tabindex="-1" aria-labelledby="editServiceTitle" aria-hidden="true">
      <div class="modal-dialog modal-dialog-centered modal-lg modal-dialog-scrollable">
        <form class="modal-content border-0 rounded-4" id="editServiceForm" onsubmit="saveServiceEdit(event)">
          <div class="modal-header">
            <h5 class="modal-title fw-bold font-heading" id="editServiceTitle">Edit service</h5>
            <button type="button" class="btn-close" data-bs-dismiss="modal" aria-label="Close"></button>
          </div>
          <div class="modal-body">
            <div class="row g-3">
              <div class="col-md-6">
                <label class="form-label fw-semibold" for="editSvcTitle">Service name</label>
                <input class="form-control" id="editSvcTitle" maxlength="120" required>
              </div>
              <div class="col-md-6">
                <label class="form-label fw-semibold" for="editSvcPrice">Price (₱)</label>
                <input class="form-control" id="editSvcPrice" type="number" min="0" max="1000000" step="0.01" required>
              </div>
              <div class="col-12">
                <label class="form-label fw-semibold" for="editSvcDesc">Description</label>
                <textarea class="form-control" id="editSvcDesc" maxlength="500" rows="2" required></textarea>
              </div>
              <div class="col-12">
                <label class="form-label fw-semibold" for="editSvcImage">Replace service photo</label>
                <input class="form-control" id="editSvcImage" type="file" accept="image/jpeg,image/png,image/webp" onchange="previewEditServiceImage(this)">
                <div class="form-text">Choose a JPEG, PNG, or WebP image up to 5 MB. Leave empty to keep the current photo.</div>
              </div>
              <div class="col-12">
                <label class="form-label fw-semibold" for="editSvcImg">Image URL (optional)</label>
                <input class="form-control" id="editSvcImg" type="text" maxlength="500" placeholder="https://example.com/service-photo.jpg" oninput="previewEditServiceUrl(this.value)">
              </div>
              <div class="col-12 d-none" id="editSvcImagePreviewWrap">
                <div class="service-image-preview">
                  <img id="editSvcImagePreview" alt="Service photo preview">
                  <span class="small text-muted">Photo preview</span>
                </div>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <button type="button" class="btn btn-outline-secondary rounded-pill" data-bs-dismiss="modal">Cancel</button>
            <button type="submit" class="btn btn-pink rounded-pill" id="saveServiceEditButton">Save changes</button>
          </div>
        </form>
      </div>
    </div>

    <!-- SERVICE DELETE CONFIRMATION -->
    <div class="modal fade" id="deleteServiceModal" tabindex="-1" aria-labelledby="deleteServiceTitle" aria-describedby="deleteServiceDescription" aria-hidden="true" data-bs-backdrop="static" data-bs-keyboard="false">
      <div class="modal-dialog modal-dialog-centered modal-sm">
        <div class="modal-content border-0 rounded-4 service-delete-modal">
          <div class="modal-body text-center p-4">
            <div class="service-delete-icon" aria-hidden="true">
              <i class="fa-solid fa-trash-can"></i>
            </div>
            <h5 class="fw-bold font-heading mb-2" id="deleteServiceTitle">Delete service?</h5>
            <p class="small text-muted mb-3">
              Permanently remove <strong id="deleteServiceName"></strong> from your services?
            </p>
            <div class="service-delete-note small text-start mb-4" id="deleteServiceDescription">
              <i class="fa-solid fa-circle-info text-pink me-1" aria-hidden="true"></i>
              If you may need it again, cancel and deactivate it instead.
            </div>
            <div class="d-flex gap-2">
              <button type="button" class="btn btn-outline-secondary flex-fill rounded-pill" id="cancelDeleteServiceButton" data-bs-dismiss="modal">
                Cancel
              </button>
              <button type="button" class="btn btn-danger flex-fill rounded-pill fw-semibold" id="confirmDeleteServiceButton" onclick="confirmDeleteService()">
                Delete service
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- LOGOUT CONFIRMATION -->
    <div class="modal fade" id="logoutModal" tabindex="-1">
      <div class="modal-dialog modal-dialog-centered modal-sm">
        <div class="modal-content border-0 rounded-4 text-center p-4">
          <i class="fa-solid fa-right-from-bracket fs-2 text-pink mb-2"></i>
          <h5 class="fw-bold font-heading">Log out?</h5>
          <p class="text-muted small mb-4">Do you really want to log out?</p>
          <div class="d-flex gap-2">
            <button
              class="btn btn-outline-secondary flex-fill rounded-pill"
              data-bs-dismiss="modal"
            >
              Cancel</button
            ><button
              class="btn btn-pink flex-fill rounded-pill"
              onclick="confirmLogout()"
            >
              Yes, log out
            </button>
          </div>
        </div>
      </div>
    </div>

    <!-- JAVASCRIPT LOGIC -->
    <script src="https://code.jquery.com/jquery-3.6.4.min.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js"></script>
    <script src="auth.js?v=<?php echo filemtime(__DIR__ . '/auth.js'); ?>"></script>

    <script src="script.js"></script>
  </body>
</html>
