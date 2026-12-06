<?php
session_start();
header("Content-Type: text/html; charset=utf-8");
?>
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Register - DJ Salon</title>
    <link href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css" rel="stylesheet" />
    <link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css" />
    <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&family=Playfair+Display:ital,wght@0,600;0,700;1,600&display=swap" rel="stylesheet" />
    <link rel="stylesheet" href="style.css" />
    <style>
      body { min-height: 100vh; padding: 1.5rem 1rem; background: linear-gradient(rgba(28, 17, 22, 0.68), rgba(28, 17, 22, 0.88)), url("image/register/salonbackground.jpg") center / cover fixed; }
      .register-shell { width: min(100%, 680px); margin: 0 auto; }
      .register-shell .modal-content { max-height: calc(100vh - 3rem); overflow-y: auto; }
    </style>
  </head>
  <body>
    <main class="container register-shell py-3">
      <div class="d-flex justify-content-between align-items-center mb-3">
        <a class="navbar-brand fw-bold text-decoration-none" href="index.php"><i class="fa-solid fa-scissors me-2 text-pink"></i>DJ <span>Salon</span></a>
        <a class="btn btn-outline-light btn-sm rounded-pill px-3" href="login.php">Sign in</a>
      </div>
      <section class="glass-modal">
        <div class="modal-content border-0">
          <div class="p-4">
            <h1 class="fw-bold font-heading text-pink fs-3 mb-3"><i class="fa-solid fa-user-shield me-2"></i>Create an account</h1>
            <p class="small text-white-50">Complete the ID and live-selfie verification before creating your account. Your ID images are checked by OCR on the salon server and are not retained; your verified face descriptor is encrypted before it is stored.</p>
            <form id="registerForm" novalidate>
                  <ol
                    class="verification-steps"
                    id="verificationSteps"
                    aria-label="Identity verification steps"
                  >
                    <li
                      class="verification-step is-active"
                      data-step-indicator="1"
                      aria-current="step"
                    >
                      <span class="verification-step-number">1</span>ID
                    </li>
                    <li class="verification-step" data-step-indicator="2">
                      <span class="verification-step-number">2</span>Details
                    </li>
                    <li class="verification-step" data-step-indicator="3">
                      <span class="verification-step-number">3</span>Selfie
                    </li>
                    <li class="verification-step" data-step-indicator="4">
                      <span class="verification-step-number">4</span>Verify
                    </li>
                    <li class="verification-step" data-step-indicator="5">
                      <span class="verification-step-number">5</span>Result
                    </li>
                  </ol>

                  <section
                    class="verification-panel"
                    data-verification-panel="1"
                    aria-labelledby="verificationStepTitle1"
                  >
                    <h5 id="verificationStepTitle1" class="fw-bold text-white">
                      Capture both sides of your ID
                    </h5>
                    <p class="small text-white-50">
                      Capture the front first, then the back. Keep each side
                      clear and fully in frame. School/student IDs and common
                      Philippine IDs are supported. Text recognition identifies
                      the likely type but does not authenticate the document.
                    </p>
                    <div class="verification-note p-3 small mb-3">
                      <div class="fw-bold text-white mb-1">
                        <i class="fa-solid fa-shield-halved text-pink me-1"></i>
                        Private identity processing
                      </div>
                      <div class="form-check">
                        <input
                          class="form-check-input"
                          type="checkbox"
                          id="verificationConsent"
                        />
                        <label
                          class="form-check-label"
                          for="verificationConsent"
                        >
                          I consent to server-side OCR verification of both ID
                          images. They are processed for registration and not
                          retained. My verified face descriptor is securely
                          stored for account login.
                        </label>
                      </div>
                    </div>
                    <div
                      id="idTypeSelectionWrap"
                      class="verification-note p-3 mb-3"
                    >
                      <label
                        for="idTypeSelect"
                        class="form-label small text-white-50 fw-semibold"
                        >Choose your ID type before uploading or capturing it</label
                      >
                      <select
                        id="idTypeSelect"
                        class="form-select bg-dark text-white border-secondary mb-2"
                      >
                        <option value="">Select ID type</option>
                        <option value="national_id">Philippine National ID / PhilSys</option>
                        <option value="school_id">School or student ID</option>
                        <option value="drivers_license">Driver's license</option>
                        <option value="passport">Passport</option>
                        <option value="umid_sss_gsis">UMID / SSS / GSIS ID</option>
                        <option value="philhealth">PhilHealth ID</option>
                        <option value="postal_id">Postal ID</option>
                        <option value="prc_id">PRC ID</option>
                        <option value="voters_id">Voter's ID</option>
                        <option value="tin_id">TIN ID</option>
                      </select>
                      <div class="form-text text-white-50">
                        Upload readable front and back images of the same ID.
                        OCR may not identify every ID, but any detected type
                        must match your selection.
                      </div>
                      <div
                        id="idTypeStatus"
                        class="small mt-2"
                        role="status"
                        aria-live="polite"
                      ></div>
                    </div>
                    <label
                      for="idImage"
                      class="form-label small text-white-50 fw-semibold"
                      ><span id="idImageLabel">Front of government-issued or school ID</span></label
                    >
                    <input
                      type="file"
                      class="form-control bg-dark text-white border-secondary"
                      id="idImage"
                      accept="image/jpeg,image/png,image/webp"
                      capture="environment"
                      disabled
                    />
                    <div class="text-danger small mt-1 d-none" id="idFrontErr"></div>
                    <div class="text-danger small mt-1 d-none" id="idBackErr"></div>
                    <div class="form-text text-white-50">
                      Choose the ID type above and give consent to enable
                      uploading or camera capture. Use a JPEG, PNG, or WebP
                      image up to 10 MB; capture the front first, then the back.
                    </div>
                    <button
                      type="button"
                      class="btn btn-link btn-sm text-white-50 px-0 d-none"
                      id="retakeIdFrontButton"
                    >
                      Retake front of ID
                    </button>
                    <button
                      type="button"
                      class="btn btn-link btn-sm text-white-50 px-0 d-none"
                      id="retakeIdBackButton"
                    >
                      Retake back of ID
                    </button>
                    <div class="verification-note p-3 mt-3">
                      <div class="small text-white-50 mb-2">
                        Or capture this side directly with your camera.
                      </div>
                      <video
                        id="idCaptureVideo"
                        autoplay
                        muted
                        playsinline
                        class="d-none"
                      ></video>
                      <div class="d-flex gap-2">
                        <button
                          type="button"
                          class="btn btn-outline-light rounded-pill flex-fill"
                          id="startIdCameraButton"
                          disabled
                        >
                          Use camera
                        </button>
                        <button
                          type="button"
                          class="btn btn-pink rounded-pill flex-fill d-none"
                          id="captureIdButton"
                          disabled
                        >
                          Capture front
                        </button>
                      </div>
                      <div
                        id="idCameraStatus"
                        class="small mt-2"
                        role="status"
                        aria-live="polite"
                      ></div>
                    </div>
                    <div
                      id="idProcessStatus"
                      class="small mt-2"
                      role="status"
                      aria-live="polite"
                    ></div>
                    <div
                      id="idPreviewWrap"
                      class="verification-preview mt-3 d-none"
                    >
                      <img id="idPreview" alt="Preview of the current ID side" />
                    </div>
                  </section>

                  <section
                    class="verification-panel d-none"
                    data-verification-panel="2"
                    aria-labelledby="verificationStepTitle2"
                    hidden
                  >
                    <h5 id="verificationStepTitle2" class="fw-bold text-white">
                      Your ID details
                    </h5>
                    <p class="small text-white-50">
                      We auto-fill details found on your ID. Fields OCR cannot
                      read remain blank for you to enter; you can also retake
                      a clearer image. Enter your full name and email address
                      before continuing. Date of birth is optional only for
                      school IDs.
                    </p>
                    <div
                      id="reviewIdStatus"
                      class="identity-extraction-status small mb-3"
                      role="status"
                      aria-live="polite"
                    ></div>
                    <div
                      id="reviewIdTypeStatus"
                      class="small mb-2"
                      role="status"
                      aria-live="polite"
                    ></div>
                    <div
                      id="reviewIdPreviewWrap"
                      class="verification-preview mb-3 d-none"
                    >
                      <div class="row g-2">
                        <div class="col-12">
                          <div class="small text-white-50 mb-1">Front of ID</div>
                          <img id="reviewFrontIdPreview" alt="Front of the uploaded ID" />
                        </div>
                        <div class="col-12">
                          <div class="small text-white-50 mb-1">Back of ID</div>
                          <img id="reviewBackIdPreview" alt="Back of the uploaded ID" />
                        </div>
                      </div>
                    </div>
                    <div class="row g-2 mb-3">
                      <div class="col-md-4">
                        <label
                          for="regLastName"
                          class="form-label small text-white-50 fw-semibold"
                          >Last Name</label
                        >
                        <input
                          type="text"
                          class="form-control bg-dark text-white border-secondary"
                          id="regLastName"
                          maxlength="60"
                          autocomplete="family-name"
                          required
                          aria-required="true"
                          aria-describedby="regNameErr"
                          placeholder="Last name"
                        />
                      </div>
                      <div class="col-md-4">
                        <label
                          for="regFirstName"
                          class="form-label small text-white-50 fw-semibold"
                          >First Name</label
                        >
                        <input
                          type="text"
                          class="form-control bg-dark text-white border-secondary"
                          id="regFirstName"
                          maxlength="60"
                          autocomplete="given-name"
                          required
                          aria-required="true"
                          aria-describedby="regNameErr"
                          placeholder="First name"
                        />
                      </div>
                      <div class="col-md-4">
                        <label
                          for="regMiddleName"
                          class="form-label small text-white-50 fw-semibold"
                          >Middle Name</label
                        >
                        <input
                          type="text"
                          class="form-control bg-dark text-white border-secondary"
                          id="regMiddleName"
                          maxlength="60"
                          autocomplete="additional-name"
                          aria-describedby="regNameErr"
                          placeholder="Middle name (optional)"
                        />
                      </div>
                      <div
                        class="col-12 text-danger small mt-1 d-none"
                        id="regNameErr"
                      ></div>
                    </div>
                    <div id="emailContactWrap" class="mb-3">
                      <label
                        for="regEmail"
                        class="form-label small text-white-50 fw-semibold"
                        >Email Address</label
                      >
                      <input
                        type="email"
                        autocomplete="email"
                        maxlength="254"
                        class="form-control bg-dark text-white border-secondary"
                        id="regEmail"
                        placeholder="you@example.com"
                        required
                        aria-required="true"
                      />
                      <div class="form-text text-white-50">
                        Enter a valid email address from any provider.
                      </div>
                      <div
                        class="text-danger small mt-1 d-none"
                        id="regEmailErr"
                      ></div>
                    </div>
                    <div class="mb-3">
                      <label
                        for="regDob"
                        class="form-label small text-white-50 fw-semibold"
                        >Date of Birth</label
                      >
                      <input
                        type="text"
                        class="form-control bg-dark text-white border-secondary"
                        id="regDob"
                        inputmode="numeric"
                        autocomplete="bday"
                        maxlength="10"
                        required
                        aria-required="true"
                        placeholder="Auto-filled from ID, or enter manually"
                      />
                      <div
                        class="text-danger small mt-1 d-none"
                        id="regDobErr"
                      ></div>
                      <div class="form-text text-white-50" id="regDobHelp">
                        Required unless you selected a school ID. Enter MM/DD/YYYY or YYYY-MM-DD if the ID does not show your birth date.
                      </div>
                    </div>
                    <div class="mb-3">
                      <label
                        for="regAddress"
                        class="form-label small text-white-50 fw-semibold"
                        >Address (optional)</label
                      >
                      <textarea
                        class="form-control bg-dark text-white border-secondary"
                        id="regAddress"
                        rows="2"
                        autocomplete="off"
                        placeholder="Enter your address"
                      ></textarea>
                    </div>
                    <div class="d-flex gap-2">
                      <button
                        type="button"
                        class="btn btn-outline-light rounded-pill flex-fill"
                        data-step-back="1"
                      >
                        Back
                      </button>
                      <button
                        type="button"
                        class="btn btn-pink rounded-pill flex-fill"
                        id="continueToSelfieButton"
                      >
                        Continue
                      </button>
                    </div>
                  </section>

                  <section
                    class="verification-panel d-none"
                    data-verification-panel="3"
                    aria-labelledby="verificationStepTitle3"
                    hidden
                  >
                    <h5 id="verificationStepTitle3" class="fw-bold text-white">
                      Take a live selfie
                    </h5>
                    <p class="small text-white-50">
                      Center your face inside the oval and hold still. Your
                      selfie will be captured automatically after three seconds.
                    </p>
                    <div
                      class="face-camera-stage"
                      id="faceCameraStage"
                      aria-label="Live camera view with face-position guide"
                    >
                      <video
                        id="faceVideo"
                        autoplay
                        muted
                        playsinline
                        class="d-none"
                      ></video>
                      <div
                        id="faceGuide"
                        class="face-guide d-none"
                        aria-hidden="true"
                      ></div>
                    </div>
                    <div
                      id="faceLiveStatus"
                      class="small mt-2"
                      role="status"
                      aria-live="polite"
                    >
                      Start your camera when you’re ready.
                    </div>
                    <div id="faceCaptureControls" class="d-flex gap-2 mt-3">
                      <button
                        type="button"
                        class="btn btn-outline-light rounded-pill flex-fill"
                        id="startCameraButton"
                        disabled
                      >
                        Start camera
                      </button>
                      <button
                        type="button"
                        class="btn btn-pink rounded-pill flex-fill d-none"
                        id="captureFaceButton"
                        disabled
                      >
                        Auto capture
                      </button>
                    </div>
                    <div class="d-flex mt-2">
                      <button
                        type="button"
                        class="btn btn-link text-white-50 text-decoration-none px-0"
                        data-step-back="2"
                      >
                        Back to ID details
                      </button>
                    </div>
                  </section>

                  <section
                    class="verification-panel d-none"
                    data-verification-panel="4"
                    aria-labelledby="verificationStepTitle4"
                    hidden
                  >
                    <h5 id="verificationStepTitle4" class="fw-bold text-white">
                      Verify your identity
                    </h5>
                    <p class="small text-white-50">
                      We’ll compare the captured selfie with the face on your ID
                      on this device. Registration can continue only if they
                      match.
                    </p>
                    <div class="verification-result p-3 small mb-3">
                      <i class="fa-solid fa-lock text-pink me-1"></i>
                      Facial images are processed temporarily in this browser
                      and are not uploaded or persisted.
                    </div>
                    <div
                      id="selfiePreviewWrap"
                      class="verification-preview mb-3 d-none"
                    >
                      <canvas
                        id="selfiePreview"
                        aria-label="Captured selfie preview"
                      ></canvas>
                    </div>
                    <div
                      id="faceProcessStatus"
                      class="small mb-3"
                      role="status"
                      aria-live="polite"
                    ></div>
                    <div class="d-flex gap-2">
                      <button
                        type="button"
                        class="btn btn-outline-light rounded-pill flex-fill"
                        data-step-back="3"
                      >
                        Retake selfie
                      </button>
                      <button
                        type="button"
                        class="btn btn-pink rounded-pill flex-fill"
                        id="verifyIdentityButton"
                      >
                        <i class="fa-solid fa-shield-halved me-1"></i>Verify
                        identity
                      </button>
                    </div>
                  </section>

                  <section
                    class="verification-panel d-none"
                    data-verification-panel="5"
                    aria-labelledby="verificationStepTitle5"
                    hidden
                  >
                    <h5 id="verificationStepTitle5" class="fw-bold text-white">
                      Verification result
                    </h5>
                    <div
                      id="verificationResult"
                      class="verification-result p-3 mb-3"
                      role="status"
                      aria-live="polite"
                    ></div>
                    <button
                      type="button"
                      class="btn btn-outline-light rounded-pill w-100 mb-3 d-none"
                      id="retrySelfieButton"
                    >
                      Retake selfie and try again
                    </button>
                    <div id="registrationDetails" class="d-none">
                      <p class="small text-white-50">
                        Identity check passed. Finish setting up your account.
                      </p>
                      <div class="mb-3">
                        <label
                          for="regUser"
                          class="form-label small text-white-50 fw-semibold"
                          >Username / Name</label
                        >
                        <input
                          type="text"
                          class="form-control bg-dark text-white border-secondary"
                          id="regUser"
                          required
                          aria-required="true"
                          placeholder="Enter username or name"
                        />
                        <div
                          class="text-danger small mt-1 d-none"
                          id="regUserErr"
                        ></div>
                      </div>
                      <div class="mb-3">
                        <label class="form-label small text-white-50 fw-semibold"
                          >Email verification</label
                        >
                        <div
                          class="small text-white-50 mb-2"
                          id="registrationEmailSummaryWrap"
                        >
                          Account email:
                          <span id="registrationEmailSummary"></span>
                          <button
                            type="button"
                            class="btn btn-link btn-sm text-pink p-0 ms-1"
                            id="editRegistrationEmailButton"
                          >
                            Edit
                          </button>
                        </div>
                        <p class="small text-white-50 mb-3">
                          A verification code will be sent to this email address.
                        </p>
                        <button
                          type="button"
                          class="btn btn-outline-light rounded-pill w-100 mb-3"
                          id="sendVerificationCodeButton"
                        >
                          Send verification code
                        </button>
                        <div id="verificationCodeWrap" class="mb-3 d-none">
                          <label
                            for="verificationCode"
                            class="form-label small text-white-50 fw-semibold"
                            >Enter the 6-digit code</label
                          >
                          <div class="input-group">
                            <input
                              type="text"
                              inputmode="numeric"
                              autocomplete="one-time-code"
                              maxlength="6"
                              class="form-control bg-dark text-white border-secondary"
                              id="verificationCode"
                              placeholder="6-digit code"
                            />
                            <button
                              type="button"
                              class="btn btn-pink"
                              id="verifyContactCodeButton"
                              disabled
                            >
                              Verify
                            </button>
                          </div>
                        </div>
                        <div
                          id="contactVerificationStatus"
                          class="small mb-3"
                          role="status"
                          aria-live="polite"
                        ></div>
                      </div>
                      <div class="mb-3">
                        <label
                          for="regPassword"
                          class="form-label small text-white-50 fw-semibold"
                          >Password</label
                        >
                        <input
                          type="password"
                          class="form-control bg-dark text-white border-secondary"
                          id="regPassword"
                          placeholder="Enter password"
                          required
                          aria-required="true"
                        />
                        <div
                          class="text-danger small mt-1 d-none"
                          id="regPassErr"
                        ></div>
                      </div>
                      <div class="mb-4">
                        <label
                          for="regConfirm"
                          class="form-label small text-white-50 fw-semibold"
                          >Confirm Password</label
                        >
                        <input
                          type="password"
                          class="form-control bg-dark text-white border-secondary"
                          id="regConfirm"
                          placeholder="Confirm password"
                          required
                          aria-required="true"
                        />
                        <div
                          class="text-danger small mt-1 d-none"
                          id="regConfErr"
                        ></div>
                      </div>
                      <div
                        id="registrationSaveStatus"
                        class="small text-danger mb-3 d-none"
                        role="alert"
                        aria-live="polite"
                      ></div>
                      <button
                        type="submit"
                        id="registerSubmitButton"
                        class="btn btn-pink w-100 rounded-pill py-2.5 fw-bold"
                        disabled
                      >
                        Create Account
                      </button>
                    </div>
                  </section>
                </form>
          </div>
        </div>
      </section>
    </main>
    <script src="https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.js"></script>
    <script src="https://code.jquery.com/jquery-3.6.4.min.js"></script>
    <script src="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/js/bootstrap.bundle.min.js"></script>
    <script src="auth.js"></script>
    <script src="register.js"></script>
  </body>
</html>