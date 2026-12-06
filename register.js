$(document).ready(function () {
        const errorFields = {
          "#regNameErr": "#regLastName, #regFirstName, #regMiddleName",
          "#regDobErr": "#regDob",
          "#regUserErr": "#regUser",
          "#regEmailErr": "#regEmail",
          "#regPassErr": "#regPassword",
          "#regConfErr": "#regConfirm",
        };
        const setErr = (id, msg) => {
          $(id).text(msg).toggleClass("d-none", !msg);
          const field = $(errorFields[id] || []);
          field
            .toggleClass("is-invalid", Boolean(msg))
            .attr("aria-invalid", msg ? "true" : "false");
        };
  let contactVerification = {
    challengeId: null,
    verificationToken: null,
    channel: null,
    contact: null,
  };
  let contactVerificationRequestBusy = false;
  const resendCooldowns = new Map();
  let resendCooldownTimer = null;
  const getVerificationChannel = () => "email";
  const emailAddressError =
    "Enter a valid email address (for example, name@example.com).";
  const registrationEmailPattern =
    /^(?=.{1,64}@)[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i;
  const registrationNamePattern =
    /^\p{L}[\p{L}\p{M}]*(?:[ '\u2019.-]\p{L}[\p{L}\p{M}]*)*(?:,\s*\p{L}[\p{L}\p{M}]*(?:[ '\u2019.-]\p{L}[\p{L}\p{M}]*)*\.?)?$/u;
  const normalizeRegistrationEmail = (value) => {
    const email = String(value || "").trim().toLowerCase();
    return email.length <= 254 && registrationEmailPattern.test(email)
      ? email
      : null;
  };
  const isValidRegistrationName = (name) =>
    name.length <= 120 && registrationNamePattern.test(name);
  const getRegistrationNameParts = () => ({
    lastName: String($("#regLastName").val() || "")
      .trim()
      .replace(/\s+/g, " "),
    firstName: String($("#regFirstName").val() || "")
      .trim()
      .replace(/\s+/g, " "),
    middleName: String($("#regMiddleName").val() || "")
      .trim()
      .replace(/\s+/g, " "),
  });
  const getRegistrationFullName = () => {
    const { firstName, middleName, lastName } = getRegistrationNameParts();
    return [firstName, middleName, lastName].filter(Boolean).join(" ");
  };
  const splitExtractedFullName = (value) => {
    const fullName = String(value || "").replace(/\s+/g, " ").trim();
    if (!fullName) {
      return { lastName: "", firstName: "", middleName: "" };
    }
    if (fullName.includes(",")) {
      const [lastName, ...givenNameParts] = fullName.split(",");
      const givenNames = givenNameParts.join(" ").trim().split(/\s+/);
      return {
        lastName: lastName.trim(),
        firstName: givenNames.shift() || "",
        middleName: givenNames.join(" "),
      };
    }
    const nameParts = fullName.split(/\s+/);
    if (nameParts.length === 1) {
      return { lastName: "", firstName: nameParts[0], middleName: "" };
    }
    const lastName = nameParts.pop() || "";
    return {
      lastName,
      firstName: nameParts.shift() || "",
      middleName: nameParts.join(" "),
    };
  };
  const updateRegistrationEmailSummary = () =>
    $("#registrationEmailSummary").text(
      String($("#regEmail").val() || "").trim() || "Not entered",
    );
  const getVerificationContact = () => {
    return normalizeRegistrationEmail($("#regEmail").val());
  };
  const setContactVerificationStatus = (message, success = false) =>
    $("#contactVerificationStatus")
      .text(message)
      .toggleClass("text-success", Boolean(message) && success)
      .toggleClass("text-danger", Boolean(message) && !success)
      .toggleClass("d-none", !message);
  const resetContactVerification = (message = "") => {
    contactVerification = {
      challengeId: null,
      verificationToken: null,
      channel: null,
      contact: null,
    };
    $("#verificationCode").val("");
    $("#verificationCodeWrap").addClass("d-none");
    $("#registerSubmitButton").prop("disabled", true);
    setContactVerificationStatus(message);
    updateContactVerificationControls();
    updateRegistrationEmailSummary();
  };
  const resetAfterContactChange = () => {
    const hasPendingOrVerifiedCode = Boolean(
      contactVerification.challengeId ||
        contactVerification.verificationToken,
    );
    if (
      hasPendingOrVerifiedCode &&
      contactVerification.channel === getVerificationChannel() &&
      contactVerification.contact === getVerificationContact()
    ) {
      updateContactVerificationControls();
      return;
    }
    resetContactVerification(
      hasPendingOrVerifiedCode
        ? "Contact changed. Request and verify a new code."
        : "",
    );
  };
  const startResendCooldown = (channel, contact, seconds) => {
    if (!Number.isInteger(seconds) || seconds < 1) return;
    resendCooldowns.set(`${channel}:${contact}`, Date.now() + seconds * 1000);
    if (resendCooldownTimer === null) {
      resendCooldownTimer = setInterval(() => {
        const now = Date.now();
        for (const [key, until] of resendCooldowns) {
          if (until <= now) resendCooldowns.delete(key);
        }
        updateContactVerificationControls();
        if (!resendCooldowns.size) {
          clearInterval(resendCooldownTimer);
          resendCooldownTimer = null;
        }
      }, 250);
    }
    updateContactVerificationControls();
  };
  const updateContactVerificationControls = () => {
    const channel = getVerificationChannel();
    const contact = getVerificationContact();
    const cooldownKey = channel && contact ? `${channel}:${contact}` : "";
    const cooldownUntil = resendCooldowns.get(cooldownKey) || 0;
    const resendWaitSeconds = Math.max(
      0,
      Math.ceil((cooldownUntil - Date.now()) / 1000),
    );
    if (!resendWaitSeconds && cooldownKey) resendCooldowns.delete(cooldownKey);
    const isVerified =
      Boolean(contactVerification.verificationToken) &&
      contactVerification.channel === channel &&
      contactVerification.contact === contact;
    $("#sendVerificationCodeButton").prop(
      "disabled",
      !contact ||
        contactVerificationRequestBusy ||
        resendWaitSeconds > 0 ||
        isVerified,
    ).text(
      isVerified
        ? "Email verified"
        : resendWaitSeconds
        ? `Resend available in ${resendWaitSeconds}s`
          : contactVerification.challengeId
            ? "Resend verification code"
            : "Send verification code",
    );
    $("#verifyContactCodeButton").prop(
      "disabled",
      contactVerificationRequestBusy ||
        !contactVerification.challengeId ||
        !/^\d{6}$/.test($("#verificationCode").val()),
    );
    $("#registerSubmitButton").prop("disabled", !isVerified);
  };
  const sendVerificationRequest = async (path, body) => {
    let response;
    try {
      response = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    } catch (error) {
      throw new Error(
        "Cannot reach the DJ Salon API. Start the backend and open the registration page at http://localhost:3000/register.php.",
      );
    }
    let result;
    try {
      result = await response.json();
    } catch {
      throw new Error("The verification service returned an invalid response.");
    }
    if (!response.ok) {
      const error = new Error(
        result && result.error
          ? result.error
          : "The verification request could not be completed.",
      );
      error.status = response.status;
      if (Number.isInteger(result && result.retryAfterSeconds)) {
        error.retryAfterSeconds = result.retryAfterSeconds;
      }
      throw error;
    }
    return result;
  };
  const checkMatch = () => {
          const c = $("#regConfirm").val();
          setErr(
            "#regConfErr",
            c && c !== $("#regPassword").val() ? "Password not match" : "",
          );
          return !c || c === $("#regPassword").val();
        };
        $("#regLastName, #regFirstName, #regMiddleName").on("input", function () {
          $(this).removeClass("identity-extracted-field");
          setErr("#regNameErr", "");
          setVerificationStatus("#reviewIdStatus", "");
        });
        $("#regDob").on("input", function () {
          $(this).removeClass("identity-extracted-field");
          setErr("#regDobErr", "");
          setVerificationStatus("#reviewIdStatus", "");
        });
        $("#regDob").on("blur", function () {
          const dateOfBirth = parseDateOfBirth(this.value);
          if (dateOfBirth) this.value = formatDateOfBirth(dateOfBirth);
        });
        $("#regAddress").on("input", () => {
          setVerificationStatus("#reviewIdStatus", "");
        });
        $("#regEmail").on("input", function () {
          setErr("#regEmailErr", "");
          updateRegistrationEmailSummary();
          if (getVerificationChannel() === "email") {
            resetAfterContactChange();
          }
        });
        $("#regEmail").on("blur", function () {
          const email = String(this.value || "").trim();
          setErr(
            "#regEmailErr",
            !email
              ? "Enter your email address."
              : normalizeRegistrationEmail(email)
                ? ""
                : emailAddressError,
          );
        });
        $("#regPassword, #regConfirm").on("input", checkMatch);
        $("#regUser").on("input", () => setErr("#regUserErr", ""));
        $("#regUser, #regPassword, #regConfirm").on(
          "input",
          () => $("#registrationSaveStatus").addClass("d-none").text(""),
        );
        $("#verificationCode").on("input", function () {
          this.value = this.value.replace(/\D/g, "").slice(0, 6);
          updateContactVerificationControls();
        });
        updateContactVerificationControls();
        updateRegistrationEmailSummary();
        $("#sendVerificationCodeButton").on("click", async function () {
          if (contactVerificationRequestBusy) return;
          const channel = getVerificationChannel();
          const contact = getVerificationContact();
          if (!contact) {
            setErr(
              "#regEmailErr",
              String($("#regEmail").val() || "").trim()
                ? emailAddressError
                : "Enter your email address.",
            );
            $("#regEmail").trigger("focus");
            return;
          }
          resetContactVerification();
          contactVerificationRequestBusy = true;
          const button = $(this);
          button.prop("disabled", true).text("Sending code...");
          try {
            const result = await sendVerificationRequest(
              "/api/verification/send",
              { channel, contact },
            );
            if (
              !result ||
              typeof result.challengeId !== "string" ||
              !result.challengeId
            ) {
              throw new Error(
                "The verification service did not return a valid challenge.",
              );
            }
            startResendCooldown(
              channel,
              contact,
              result.resendAfterSeconds,
            );
            if (
              getVerificationChannel() !== channel ||
              getVerificationContact() !== contact
            ) {
              return;
            }
            contactVerification.challengeId = result.challengeId;
            contactVerification.channel = channel;
            contactVerification.contact = contact;
            $("#verificationCodeWrap").removeClass("d-none");
            setContactVerificationStatus(
              "A verification code was sent to your email address. It stays valid for 5 minutes. Only the latest code sent is valid. You can request another after 60 seconds.",
              true,
            );
            $("#verificationCode").trigger("focus");
          } catch (error) {
            if (error && error.retryAfterSeconds) {
              startResendCooldown(channel, contact, error.retryAfterSeconds);
            }
            setContactVerificationStatus(
              error && error.message
                ? `Could not send the verification code: ${error.message}`
                : "Could not send the verification code. Please try again.",
            );
          } finally {
            contactVerificationRequestBusy = false;
            button.text("Send verification code");
            updateContactVerificationControls();
          }
        });
        $("#verifyContactCodeButton").on("click", async function () {
          if (contactVerificationRequestBusy) return;
          if (!contactVerification.challengeId) return;
          const channel = contactVerification.channel;
          const contact = contactVerification.contact;
          const code = $("#verificationCode").val();
          if (
            getVerificationChannel() !== channel ||
            getVerificationContact() !== contact
          ) {
            resetContactVerification(
              "Contact changed. Request and verify a new code.",
            );
            return;
          }
          contactVerificationRequestBusy = true;
          const button = $(this);
          button.prop("disabled", true).text("Checking...");
          try {
            const result = await sendVerificationRequest(
              "/api/verification/verify",
              { challengeId: contactVerification.challengeId, code },
            );
            if (
              !result ||
              typeof result.verificationToken !== "string" ||
              !result.verificationToken
            ) {
              throw new Error(
                "The verification service did not return a valid confirmation.",
              );
            }
            if (
              getVerificationChannel() !== channel ||
              getVerificationContact() !== contact
            ) {
              resetContactVerification(
                "Contact changed. Request and verify a new code.",
              );
              return;
            }
            contactVerification.verificationToken =
              result.verificationToken;
            setContactVerificationStatus(
              "Email address verified. You can create your account.",
              true,
            );
          } catch (error) {
            if (
              error &&
              typeof error.message === "string" &&
              error.message.includes("expired")
            ) {
              resetContactVerification(
                "This code is no longer active. Request the latest code and enter it here.",
              );
            } else {
              setContactVerificationStatus(
                error && error.message
                  ? `Code verification failed: ${error.message}`
                  : "Code verification failed. Check the code and try again.",
              );
            }
          } finally {
            contactVerificationRequestBusy = false;
            button.text("Verify");
            updateContactVerificationControls();
          }
        });
        const faceModelUrl =
          "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model";
        const maxIdentityImageBytes = 10 * 1024 * 1024;
        const selfieAutoCaptureDelayMs = 3000;
        const identityDocumentTypes = [
          { value: "national_id", label: "Philippine National ID / PhilSys" },
          { value: "school_id", label: "School or student ID" },
          { value: "drivers_license", label: "Driver's license" },
          { value: "passport", label: "Passport" },
          { value: "umid_sss_gsis", label: "UMID / SSS / GSIS ID" },
          { value: "philhealth", label: "PhilHealth ID" },
          { value: "postal_id", label: "Postal ID" },
          { value: "prc_id", label: "PRC ID" },
          { value: "voters_id", label: "Voter's ID" },
          { value: "tin_id", label: "TIN ID" },
        ];
        let idFaceDescriptor = null;
        let verifiedIdType = null;
        let faceVerified = false;
        let verifiedFaceDescriptor = null;
        let cameraStream = null;
        let idCameraStream = null;
        let faceModelsLoading = null;
        let verificationGeneration = 0;
        let currentVerificationStep = 1;
        let idCaptureSide = "front";
        const idImageUrls = { front: null, back: null };
        const idImageHashes = { front: null, back: null };
        const idImageFiles = { front: null, back: null };
        const idSideFields = { front: null, back: null };
        let idSidesValidationAttempted = false;
        const processingIdSides = new Set();
        const isValidIdImageHash = (hash) =>
          typeof hash === "string" && /^[0-9a-f]{64}$/i.test(hash);
        const hasIdSide = (side) =>
          Boolean(
            idSideFields[side] &&
              isValidIdImageHash(idImageHashes[side]) &&
              idImageFiles[side] &&
              idImageUrls[side],
          );
        const updateIdSideValidationErrors = () => {
          const frontMissing = !hasIdSide("front");
          const backMissing = !hasIdSide("back");
          const duplicate =
            hasIdSide("front") &&
            hasIdSide("back") &&
            idImageHashes.front.toLowerCase() ===
              idImageHashes.back.toLowerCase();
          const typeMismatch = Boolean(
            idSideFields.front?.documentType &&
              idSideFields.back?.documentType &&
              idSideFields.front.documentType !==
                idSideFields.back.documentType,
          );
          const showFrontError =
            idSidesValidationAttempted && (frontMissing || duplicate);
          const showBackError =
            idSidesValidationAttempted &&
            (backMissing || duplicate || typeMismatch);
          $("#idFrontErr")
            .text(
              showFrontError
                ? duplicate
                  ? "Front and back must be different ID images."
                  : "Upload or capture the front of your ID."
                : "",
            )
            .toggleClass("d-none", !showFrontError);
          $("#idBackErr")
            .text(
              showBackError
                ? typeMismatch
                  ? "The front and back ID types do not match. Please upload the correct back image again."
                  : duplicate
                  ? "Replace the back image with the other side of your ID."
                  : "Upload or capture the back of your ID."
                : "",
            )
            .toggleClass("d-none", !showBackError);
          $("#idImage")
            .toggleClass("is-invalid", showFrontError || showBackError)
            .attr(
              "aria-invalid",
              showFrontError || showBackError ? "true" : "false",
            );
          return { frontMissing, backMissing, duplicate, typeMismatch };
        };
        const focusField = (selector) => {
          const field = $(selector).first();
          if (!field.length) return;
          const element = field.get(0);
          if (typeof element.scrollIntoView === "function") {
            element.scrollIntoView({ behavior: "smooth", block: "center" });
          }
          field.trigger("focus");
        };
        const focusFirstInvalidField = (selectors) => {
          const selector = selectors.find((candidate) =>
            $(candidate).hasClass("is-invalid"),
          );
          if (selector) focusField(selector);
        };
        let capturedSelfieCanvas = null;
        let capturedSelfieDescriptor = null;
        let faceMonitorTimer = null;
        let faceMonitorBusy = false;
        let stableFace = { samples: 0, box: null, since: 0 };
        let selfieCaptureInProgress = false;
        let idExtractedFields = null;
        const activeOcrWorkers = new Set();
        const terminateOcrWorkers = () => {
          const workers = Array.from(activeOcrWorkers);
          activeOcrWorkers.clear();
          workers.forEach((worker) => worker.terminate());
        };
        const releaseCamera = () => {
          if (faceMonitorTimer) {
            clearTimeout(faceMonitorTimer);
            faceMonitorTimer = null;
          }
          stableFace = { samples: 0, box: null, since: 0 };
          if (cameraStream) {
            cameraStream.getTracks().forEach((track) => track.stop());
            cameraStream = null;
          }
          $("#faceVideo").addClass("d-none").get(0).srcObject = null;
          $("#faceGuide").addClass("d-none").removeClass("is-aligned");
          $("#captureFaceButton").addClass("d-none");
          $("#startCameraButton").removeClass("d-none");
        };
        const releaseIdCamera = () => {
          if (idCameraStream) {
            idCameraStream.getTracks().forEach((track) => track.stop());
            idCameraStream = null;
          }
          $("#idCaptureVideo").addClass("d-none").get(0).srcObject = null;
          $("#captureIdButton").addClass("d-none").prop("disabled", true);
          $("#startIdCameraButton").removeClass("d-none");
        };
        const waitForVideoFrame = (video, stream) =>
          new Promise((resolve, reject) => {
            let timeout;
            const cleanup = () => {
              clearTimeout(timeout);
              video.removeEventListener("loadedmetadata", checkReady);
              video.removeEventListener("loadeddata", checkReady);
              video.removeEventListener("canplay", checkReady);
              video.removeEventListener("error", handleError);
            };
            const handleError = () => {
              cleanup();
              reject(new Error("The camera preview could not be loaded."));
            };
            const checkReady = () => {
              if (!stream.getVideoTracks().some((track) => track.readyState === "live")) {
                cleanup();
                reject(new Error("The camera stream ended before a frame was ready."));
                return;
              }
              if (
                video.readyState >= 2 &&
                video.videoWidth > 0 &&
                video.videoHeight > 0
              ) {
                cleanup();
                resolve();
              }
            };
            video.addEventListener("loadedmetadata", checkReady);
            video.addEventListener("loadeddata", checkReady);
            video.addEventListener("canplay", checkReady);
            video.addEventListener("error", handleError);
            timeout = setTimeout(() => {
              cleanup();
              reject(new Error("The camera did not provide a usable video frame."));
            }, 10000);
            checkReady();
          });
        const setVerificationStatus = (selector, message, success = false) => {
          const status = $(selector);
          const isError = !!message && !success;
          if (
            status.text() === message &&
            status.hasClass("text-success") === success &&
            status.hasClass("text-danger") === isError
          ) {
            return;
          }
          status
            .text(message)
            .toggleClass("text-success", success)
            .toggleClass("text-danger", isError)
            .toggleClass("text-white-50", !message);
        };
        const setLoadingStatus = (selector, message) => {
          const status = $(selector).empty();
          $("<span>", {
            class: "spinner-border spinner-border-sm me-2",
            role: "status",
          }).appendTo(status);
          $("<span>").text(message).appendTo(status);
          status.removeClass("text-danger text-white-50").addClass("text-pink");
        };
        const setVerificationStep = (step) => {
          currentVerificationStep = step;
          $("[data-verification-panel]").each(function () {
            const active = Number(this.dataset.verificationPanel) === step;
            this.hidden = !active;
            $(this).toggleClass("d-none", !active);
          });
          $("[data-step-indicator]").each(function () {
            const number = Number(this.dataset.stepIndicator);
            $(this)
              .toggleClass("is-active", number === step)
              .toggleClass("is-complete", number < step)
              .attr("aria-current", number === step ? "step" : null);
          });
          if (step !== 3) releaseCamera();
          if (step !== 1) releaseIdCamera();
        };
        const clearCapturedSelfie = () => {
          if (capturedSelfieCanvas) {
            capturedSelfieCanvas.width = 0;
            capturedSelfieCanvas.height = 0;
            capturedSelfieCanvas = null;
          }
          capturedSelfieDescriptor = null;
          $("#selfiePreviewWrap").addClass("d-none");
          $("#selfiePreview").removeAttr("width height");
        };
        const clearIdPreview = () => {
          ["front", "back"].forEach((side) => {
            clearIdSidePreview(side);
          });
          $("#idPreviewWrap").addClass("d-none");
          $("#reviewIdPreviewWrap").addClass("d-none");
        };
        const clearIdSidePreview = (side) => {
          if (idImageUrls[side]) URL.revokeObjectURL(idImageUrls[side]);
          idImageUrls[side] = null;
          $(
            side === "front" ? "#reviewFrontIdPreview" : "#reviewBackIdPreview",
          ).removeAttr("src");
        };
        const setIdCaptureSide = (side) => {
          idCaptureSide = side;
          const label = side === "front" ? "front" : "back";
          $("#idImageLabel").text(
            `${label[0].toUpperCase()}${label.slice(1)} of government-issued or school ID`,
          );
          $("#captureIdButton").text(`Capture ${label}`);
          $("#idImage").attr(
            "aria-label",
            `${label} of government-issued or school ID`,
          );
        };
        const clearVerificationResult = () => {
          $("#verificationResult").empty();
          $("#registrationDetails, #retrySelfieButton").addClass("d-none");
          setVerificationStatus("#faceProcessStatus", "");
        };
        const showVerificationResult = (success, message) => {
          const result = $("#verificationResult").empty();
          $("<i>", {
            class: `fa-solid ${success ? "fa-circle-check text-success" : "fa-circle-xmark text-danger"} fs-3 mb-2`,
          }).appendTo(result);
          $("<div>", { class: "fw-bold mb-1" })
            .text(
              success
                ? "Identity check passed"
                : "Verification needs another try",
            )
            .appendTo(result);
          $("<p>", { class: "small mb-0" }).text(message).appendTo(result);
          $("#registrationDetails").toggleClass("d-none", !success);
          $("#retrySelfieButton").toggleClass("d-none", success);
        };
        const resetVerificationSession = () => {
          resetContactVerification();
          processingIdSides.clear();
          verificationGeneration++;
          terminateOcrWorkers();
          releaseCamera();
          releaseIdCamera();
          clearCapturedSelfie();
          clearIdPreview();
          idFaceDescriptor = null;
          verifiedIdType = null;
          faceVerified = false;
          verifiedFaceDescriptor = null;
          idExtractedFields = null;
          idSideFields.front = null;
          idSideFields.back = null;
          idImageHashes.front = null;
          idImageHashes.back = null;
          idImageFiles.front = null;
          idImageFiles.back = null;
          idSidesValidationAttempted = false;
          setIdCaptureSide("front");
          $("#retakeIdFrontButton, #retakeIdBackButton").addClass("d-none");
          $("#regLastName, #regFirstName, #regMiddleName, #regDob, #regAddress").val("");
          $("#regLastName, #regFirstName, #regMiddleName, #regDob, #regAddress")
            .prop("readonly", false)
            .removeClass("identity-extracted-field");
          setErr("#regNameErr", "");
          setErr("#regDobErr", "");
          setVerificationStatus("#reviewIdStatus", "");
          setVerificationStatus("#reviewIdTypeStatus", "");
          setVerificationStatus("#idTypeStatus", "");
          $("#idTypeSelect").val("");
          $("#regDob")
            .prop("required", true)
            .attr("aria-required", "true");
          $("#regDobHelp").text(
            "Required unless you selected a school ID. Enter MM/DD/YYYY or YYYY-MM-DD if the ID does not show your birth date.",
          );
          updateIdSideValidationErrors();
          stableFace = { samples: 0, box: null, since: 0 };
          $("#idImage").val("");
          $("#verificationConsent").prop("checked", false);
          $("#idImage, #startCameraButton, #startIdCameraButton").prop(
            "disabled",
            true,
          );
          setVerificationStatus("#idProcessStatus", "");
          setVerificationStatus("#idCameraStatus", "");
          setVerificationStatus(
            "#faceLiveStatus",
            "Start your camera when you’re ready.",
          );
          clearVerificationResult();
          setVerificationStep(1);
        };
        const loadFaceModels = async () => {
          if (!window.faceapi) {
            throw new Error(
              "Face verification library did not load. Check your internet connection and reload.",
            );
          }
          if (!faceapi.tf || typeof faceapi.tf.ready !== "function") {
            throw new Error(
              "Face verification runtime is unavailable. Reload the page and try again.",
            );
          }
          if (!faceModelsLoading) {
            faceModelsLoading = faceapi.tf
              .ready()
              .then(() =>
                Promise.all([
                  faceapi.nets.ssdMobilenetv1.loadFromUri(faceModelUrl),
                  faceapi.nets.faceLandmark68Net.loadFromUri(faceModelUrl),
                  faceapi.nets.faceRecognitionNet.loadFromUri(faceModelUrl),
                ]),
              )
              .catch((error) => {
                faceModelsLoading = null;
                throw error;
              });
          }
          await faceModelsLoading;
        };
        const recognizeFace = async (source) => {
          await loadFaceModels();
          const detections = await faceapi
            .detectAllFaces(
              source,
              new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35 }),
            )
            .withFaceLandmarks()
            .withFaceDescriptors();
          if (detections.length !== 1) {
            throw new Error(
              detections.length === 0
                ? "No face was detected. Use a clear, front-facing image."
                : "More than one face was detected. Use an image showing only one face.",
            );
          }
          return {
            descriptor: detections[0].descriptor,
            box: detections[0].detection.box,
            landmarks: detections[0].landmarks,
          };
        };
        const isValidFaceDescriptor = (descriptor) =>
          (Array.isArray(descriptor) || descriptor instanceof Float32Array) &&
          descriptor.length === 128 &&
          Array.from(descriptor).every(Number.isFinite);
        const hashIdImage = async (file) => {
          if (!window.crypto || !window.crypto.subtle) {
            throw new Error(
              "Secure image validation is unavailable. Open this page over HTTPS or localhost and try again.",
            );
          }
          const digest = await window.crypto.subtle.digest(
            "SHA-256",
            await file.arrayBuffer(),
          );
          return Array.from(new Uint8Array(digest), (byte) =>
            byte.toString(16).padStart(2, "0"),
          ).join("");
        };
        const getFacePositionMessage = (box, width, height, selfie = false) => {
          if (!width || !height) return "Waiting for a clear camera frame.";
          const centerX = (box.x + box.width / 2) / width;
          const centerY = (box.y + box.height / 2) / height;
          const faceWidth = box.width / width;
          const faceHeight = box.height / height;
          if (
            box.x < 0 ||
            box.y < 0 ||
            box.x + box.width > width ||
            box.y + box.height > height
          ) {
            return "Move back so your entire face stays inside the frame.";
          }
          if (selfie) {
            if (faceWidth < 0.14 || faceHeight < 0.28) {
              return "Move a little closer to the camera.";
            }
            if (faceWidth > 0.68 || faceHeight > 0.88) {
              return "Move a little farther from the camera.";
            }
            if (centerX < 0.32) return "Move your face slightly to the right.";
            if (centerX > 0.68) return "Move your face slightly to the left.";
            if (centerY < 0.32) return "Move your face slightly lower.";
            if (centerY > 0.68) return "Move your face slightly higher.";
          }
          return "";
        };
        const createOcrImageCanvases = (image) => {
          const maxDimension = Math.max(image.naturalWidth, image.naturalHeight);
          const scale = Math.min(2, 2800 / maxDimension);
          const width = Math.max(1, Math.round(image.naturalWidth * scale));
          const height = Math.max(1, Math.round(image.naturalHeight * scale));
          const source = document.createElement("canvas");
          source.width = width;
          source.height = height;
          const sourceContext = source.getContext("2d", {
            willReadFrequently: true,
          });
          sourceContext.drawImage(image, 0, 0, width, height);

          const enhanced = document.createElement("canvas");
          enhanced.width = width;
          enhanced.height = height;
          const enhancedContext = enhanced.getContext("2d", {
            willReadFrequently: true,
          });
          const pixels = sourceContext.getImageData(0, 0, width, height);
          for (let index = 0; index < pixels.data.length; index += 4) {
            const gray =
              pixels.data[index] * 0.299 +
              pixels.data[index + 1] * 0.587 +
              pixels.data[index + 2] * 0.114;
            const contrast = Math.max(
              0,
              Math.min(255, (gray - 128) * 1.5 + 128),
            );
            pixels.data[index] = contrast;
            pixels.data[index + 1] = contrast;
            pixels.data[index + 2] = contrast;
          }
          enhancedContext.putImageData(pixels, 0, 0);
          const threshold = document.createElement("canvas");
          threshold.width = width;
          threshold.height = height;
          const thresholdContext = threshold.getContext("2d", {
            willReadFrequently: true,
          });
          const thresholdPixels = enhancedContext.getImageData(
            0,
            0,
            width,
            height,
          );
          const histogram = new Uint32Array(256);
          let totalBrightness = 0;
          for (let index = 0; index < thresholdPixels.data.length; index += 4) {
            const gray = thresholdPixels.data[index];
            histogram[gray] += 1;
            totalBrightness += gray;
          }
          const pixelCount = width * height;
          let backgroundWeight = 0;
          let backgroundBrightness = 0;
          let thresholdValue = 128;
          let maximumVariance = 0;
          for (let value = 0; value < histogram.length; value += 1) {
            backgroundWeight += histogram[value];
            if (!backgroundWeight) continue;
            const foregroundWeight = pixelCount - backgroundWeight;
            if (!foregroundWeight) break;
            backgroundBrightness += value * histogram[value];
            const backgroundMean = backgroundBrightness / backgroundWeight;
            const foregroundMean =
              (totalBrightness - backgroundBrightness) / foregroundWeight;
            const variance =
              backgroundWeight *
              foregroundWeight *
              (backgroundMean - foregroundMean) ** 2;
            if (variance > maximumVariance) {
              maximumVariance = variance;
              thresholdValue = value;
            }
          }
          for (let index = 0; index < thresholdPixels.data.length; index += 4) {
            const value =
              thresholdPixels.data[index] > thresholdValue ? 255 : 0;
            thresholdPixels.data[index] = value;
            thresholdPixels.data[index + 1] = value;
            thresholdPixels.data[index + 2] = value;
          }
          thresholdContext.putImageData(thresholdPixels, 0, 0);
          return [source, enhanced, threshold];
        };
        const readIdText = async (worker, canvases) => {
          const recognizedTexts = [];
          let lastError = null;
          for (const [index, canvas] of canvases.entries()) {
            try {
              await worker.setParameters({
                tessedit_pageseg_mode: index === 1 ? "11" : "6",
                preserve_interword_spaces: "1",
                user_defined_dpi: "300",
              });
              const { data } = await worker.recognize(canvas);
              if (data.text && data.text.trim()) {
                recognizedTexts.push({
                  text: data.text,
                  confidence: Number.isFinite(data.confidence)
                    ? data.confidence
                    : 0,
                });
              }
            } catch (error) {
              lastError = error;
            }
          }
          if (!recognizedTexts.length && lastError) throw lastError;
          return recognizedTexts.sort(
            (first, second) => second.confidence - first.confidence,
          );
        };
        const detectIdentityDocumentType = (text) => {
          const normalized = text
            .toUpperCase()
            .replace(/[^A-Z0-9]+/g, " ")
            .replace(/\s+/g, " ")
            .trim();
          const matches = [
            [
              "national_id",
              /\b(?:PHILSYS|PHILID|NATIONAL ID|PHILIPPINE IDENTIFICATION(?: SYSTEM| CARD)?|PAMBANSANG PAGKAKAKILANLAN)\b/,
            ],
            [
              "school_id",
              /\b(?:SCHOOL(?: ID)?|STUDENT(?: S)? ID|STUDENT (?:NUMBER|NO)|UNIVERSITY(?: ID)?|COLLEGE ID)\b/,
            ],
            [
              "drivers_license",
              /\b(?:DRIVER S LICENSE|DRIVERS LICENSE|DRIVING LICENSE|LAND TRANSPORTATION OFFICE|LTO)\b/,
            ],
            ["passport", /\bPASSPORT\b/],
            [
              "umid_sss_gsis",
              /\b(?:UMID|UNIFIED MULTI PURPOSE ID|SOCIAL SECURITY SYSTEM|SSS ID|GSIS ID)\b/,
            ],
            ["philhealth", /\b(?:PHILHEALTH|PHIL HEALTH)\b/],
            ["postal_id", /\b(?:POSTAL ID|PHILPOST)\b/],
            [
              "prc_id",
              /\b(?:PRC ID|PROFESSIONAL REGULATION COMMISSION)\b/,
            ],
            ["voters_id", /\b(?:VOTERS ID|VOTER S ID|COMELEC)\b/],
            [
              "tin_id",
              /\b(?:TIN ID|TIN NO|TIN NUMBER|TAXPAYER IDENTIFICATION NUMBER|BUREAU OF INTERNAL REVENUE|BIR)\b/,
            ],
          ];
          const matchedTypes = matches
            .filter(([, pattern]) => pattern.test(normalized))
            .map(([type]) => type);
          return matchedTypes.length === 1 ? matchedTypes[0] : null;
        };
        const detectIdentityDocumentTypeFromPasses = (passes, minimum = 30) => {
          const detections = passes
            .filter(
              (pass) => pass.confidence >= minimum && pass.text.trim(),
            )
            .map((pass) => ({
              type: detectIdentityDocumentType(pass.text),
              confidence: pass.confidence,
            }))
            .filter((pass) => pass.type)
            .sort((first, second) => second.confidence - first.confidence);
          const strongest = detections[0];
          const runnerUp = detections.find(
            (pass) => pass.type !== strongest?.type,
          );
          if (
            !strongest ||
            (runnerUp && strongest.confidence - runnerUp.confidence < 10)
          ) {
            return null;
          }
          return strongest.type;
        };
        const getIdentityDocumentTypeLabel = (type) => {
          const documentType = identityDocumentTypes.find(
            (supportedType) => supportedType.value === type,
          );
          return documentType ? documentType.label : "";
        };
        const extractIdFields = (text) => {
          const lines = text
            .split(/\r?\n/)
            .map((line) => line.replace(/\s+/g, " ").trim())
            .filter(Boolean);
          const labeled = (pattern, allowNumericNextLine = false) => {
            for (let index = 0; index < lines.length; index++) {
              const match = lines[index].match(pattern);
              if (!match) continue;
              const value = (match[1] || "").replace(/^[\s:.-]+/, "").trim();
              if (value) return value;
              if (
                lines[index + 1] &&
                (!/^[\d<]/.test(lines[index + 1]) ||
                  (allowNumericNextLine && /^\d/.test(lines[index + 1]))) &&
                !/^\/?\s*(?:date of birth|birth date|date born|birthdate|birthday|dob|birth|address|residential address|home address|place of residence|surname|last name|family name|given name|first name|middle name|apelyido|pangalan)\b/i.test(
                  lines[index + 1],
                )
              ) {
                return lines[index + 1];
              }
            }
            return "";
          };
          let fullName = labeled(
            /^(?:full\s*name|cardholder(?:'s)?\s*name|holder(?:'s)?\s*name|name|pangalan)\s*[:\-]?\s*(.+)?$/i,
          );
          if (!fullName) {
            const given = labeled(
              /^(?:given\s*name|first\s*name)\s*[:\-]?\s*(.+)?$/i,
            );
            const middle = labeled(
              /^(?:middle\s*name)\s*[:\-]?\s*(.+)?$/i,
            );
            const family = labeled(
              /^(?:surname|last\s*name|family\s*name)\s*[:\-]?\s*(.+)?$/i,
            );
            fullName = [given, middle, family].filter(Boolean).join(" ");
          }
          const dateLabel =
            /^(?:date\s*of\s*birth|birth\s*date|date\s*born|birthdate|birthday|dob|birth|petsa\s*ng\s*kapanganakan)\s*[:\-]?\s*(.*)$/i;
          let dateOfBirth = "";
          const dateText = labeled(dateLabel, true);
          const isoDate = dateText.match(
            /\b(19\d{2}|20\d{2})[-/.](0?[1-9]|1[0-2])[-/.]([0-2]?\d|3[01])\b/,
          );
          const numericDate = dateText.match(
            /\b([0-3]?\d)[-/.]([0-3]?\d)[-/.](19\d{2}|20\d{2})\b/,
          );
          const namedDate = dateText.match(
            /\b([A-Za-z]{3,9})\s+([0-3]?\d),?\s+(19\d{2}|20\d{2})\b|\b([0-3]?\d)\s+([A-Za-z]{3,9})\s+(19\d{2}|20\d{2})\b/,
          );
          if (isoDate) {
            dateOfBirth = `${isoDate[1]}-${isoDate[2].padStart(2, "0")}-${isoDate[3].padStart(2, "0")}`;
          } else if (numericDate) {
            const month = Number(numericDate[1]);
            const day = Number(numericDate[2]);
            if (month <= 12 && day <= 31) {
              dateOfBirth = `${numericDate[3]}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            }
          } else if (namedDate) {
            const monthNames = [
              "jan",
              "feb",
              "mar",
              "apr",
              "may",
              "jun",
              "jul",
              "aug",
              "sep",
              "oct",
              "nov",
              "dec",
            ];
            const monthName = (namedDate[1] || namedDate[5])
              .slice(0, 3)
              .toLowerCase();
            const month = monthNames.indexOf(monthName) + 1;
            const day = namedDate[2] || namedDate[4];
            const year = namedDate[3] || namedDate[6];
            if (month && Number(day) <= 31) {
              dateOfBirth = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
            }
          }
          fullName = fullName.replace(/\s+/g, " ").trim();
          if (
            dateOfBirth &&
            !parseDateOfBirth(formatDateOfBirth(dateOfBirth))
          ) {
            dateOfBirth = "";
          }
          return { fullName, dateOfBirth };
        };
        const applyExtractedValue = (selector, value) => {
          const field = $(selector);
          if (!value) {
            field.prop("readonly", false).removeClass("identity-extracted-field");
            return;
          }
          const displayValue =
            selector === "#regDob" ? formatDateOfBirth(value) : value;
          field
            .val(displayValue)
            .prop("readonly", false)
            .addClass("identity-extracted-field");
        };
        const applyExtractedName = (fullName) => {
          const extractedParts = splitExtractedFullName(fullName);
          const selectors = {
            lastName: "#regLastName",
            firstName: "#regFirstName",
            middleName: "#regMiddleName",
          };
          Object.entries(selectors).forEach(([part, selector]) => {
            if (!$(selector).val().trim()) {
              applyExtractedValue(selector, extractedParts[part]);
            }
          });
        };
        const clearIdentityExtractedValues = () => {
          [
            "#regLastName",
            "#regFirstName",
            "#regMiddleName",
            "#regDob",
          ].forEach((selector) => {
            const field = $(selector);
            if (field.hasClass("identity-extracted-field")) field.val("");
            field
              .prop("readonly", false)
              .removeClass("identity-extracted-field");
          });
        };
        const parseDateOfBirth = (value) => {
          const input = String(value || "").trim();
          const monthFirst = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/.exec(
            input,
          );
          const yearFirst = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(
            input,
          );
          const year = Number(yearFirst?.[1] || monthFirst?.[3]);
          const month = Number(yearFirst?.[2] || monthFirst?.[1]);
          const day = Number(yearFirst?.[3] || monthFirst?.[2]);
          if (!monthFirst && !yearFirst) return "";
          const date = new Date(Date.UTC(year, month - 1, day));
          if (
            month < 1 ||
            month > 12 ||
            date.getUTCFullYear() !== year ||
            date.getUTCMonth() !== month - 1 ||
            date.getUTCDate() !== day ||
            date.getTime() > Date.UTC(
              new Date().getFullYear(),
              new Date().getMonth(),
              new Date().getDate(),
            )
          ) {
            return "";
          }
          return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        };
        const formatDateOfBirth = (value) => {
          const match = String(value || "").match(
            /^(19\d{2}|20\d{2})-(\d{2})-(\d{2})$/,
          );
          return match ? `${match[2]}/${match[3]}/${match[1]}` : value;
        };
        const validateIdentityDetails = () => {
          const extracted = idExtractedFields || {};
          applyExtractedName(extracted.fullName);
          if (!$("#regDob").val().trim()) {
            applyExtractedValue("#regDob", extracted.dateOfBirth);
          }
          const nameParts = getRegistrationNameParts();
          const values = {
            name: getRegistrationFullName(),
            dateOfBirthInput: $("#regDob").val().trim(),
            dateOfBirth: parseDateOfBirth($("#regDob").val()),
          };
          const isSchoolId = verifiedIdType === "school_id";
          const validName = isValidRegistrationName(values.name);
          const nameError = !nameParts.lastName || !nameParts.firstName
            ? "Please enter your last name and first name."
            : !validName
              ? "Enter a valid name."
              : "";
          const emailInput = String($("#regEmail").val() || "").trim();
          const emailError = !emailInput
            ? "Please enter your email address."
            : normalizeRegistrationEmail(emailInput)
              ? ""
              : emailAddressError;
          const dateOfBirthError = !values.dateOfBirthInput
            ? isSchoolId
              ? ""
              : "Please enter your date of birth."
            : !values.dateOfBirth
              ? "Enter a valid date of birth, such as MM/DD/YYYY or YYYY-MM-DD."
              : "";
          setErr("#regNameErr", nameError);
          setErr("#regEmailErr", emailError);
          setErr("#regDobErr", dateOfBirthError);
          if (nameError || emailError || dateOfBirthError) {
            setVerificationStatus(
              "#reviewIdStatus",
              nameError || emailError || dateOfBirthError,
            );
            return false;
          }
          setVerificationStatus(
            "#reviewIdStatus",
            "Your ID details are ready.",
            true,
          );
          return true;
        };

        const updateIdCaptureAvailability = () => {
          const selectedType = $("#idTypeSelect").val();
          const hasSupportedIdType = identityDocumentTypes.some(
            (documentType) => documentType.value === selectedType,
          );
          const frontType = idSideFields.front?.documentType;
          const selectedTypeMatchesFront =
            !frontType || frontType === selectedType;
          const canCaptureId =
            $("#verificationConsent").prop("checked") &&
            hasSupportedIdType &&
            selectedTypeMatchesFront;
          $("#idImage, #startIdCameraButton").prop(
            "disabled",
            !canCaptureId,
          );
        };
        $("#verificationConsent").on("change", function () {
          const allowed = this.checked;
          verificationGeneration++;
          $("#startCameraButton").prop("disabled", !allowed);
          updateIdCaptureAvailability();
          if (!allowed) {
            releaseIdCamera();
            $("#idImage").val("");
            idFaceDescriptor = null;
            verifiedIdType = null;
            faceVerified = false;
            verifiedFaceDescriptor = null;
            idExtractedFields = null;
            idSideFields.front = null;
            idSideFields.back = null;
            idImageHashes.front = null;
            idImageHashes.back = null;
            idImageFiles.front = null;
            idImageFiles.back = null;
            $("#retakeIdFrontButton, #retakeIdBackButton").addClass("d-none");
            setIdCaptureSide("front");
            $("#regLastName, #regFirstName, #regMiddleName, #regDob, #regAddress").val("");
            $("#regLastName, #regFirstName, #regMiddleName, #regDob, #regAddress")
              .prop("readonly", false)
              .removeClass("identity-extracted-field");
            setErr("#regNameErr", "");
            setErr("#regDobErr", "");
            setVerificationStatus("#reviewIdStatus", "");
            setVerificationStatus("#reviewIdTypeStatus", "");
            setVerificationStatus("#idTypeStatus", "");
            $("#idTypeSelect").val("");
            $("#regDobHelp").text(
              "Enter MM/DD/YYYY or YYYY-MM-DD if the ID does not show your birth date.",
            );
            clearCapturedSelfie();
            clearIdPreview();
            stableFace = { samples: 0, box: null, since: 0 };
            terminateOcrWorkers();
            setVerificationStatus("#idProcessStatus", "");
            setVerificationStatus("#idCameraStatus", "");
            setVerificationStatus(
              "#faceLiveStatus",
              "Start your camera when you’re ready.",
            );
            clearVerificationResult();
            setVerificationStep(1);
          }
        });

        const updateIdentityDocumentType = () => {
          const selectedType = $("#idTypeSelect").val();
          const selectedTypeIsSupported = identityDocumentTypes.some(
            (documentType) => documentType.value === selectedType,
          );
          const frontType = idSideFields.front?.documentType;
          const backType = idSideFields.back?.documentType;
          const hasFrontImage = Boolean(idSideFields.front);
          const hasBackImage = Boolean(idSideFields.back);
          const selectedTypeLabel = getIdentityDocumentTypeLabel(selectedType);
          let statusMessage;
          if (frontType && frontType !== selectedType) {
            verifiedIdType = null;
            statusMessage = `The front appears to be a ${getIdentityDocumentTypeLabel(frontType)}. Select that type or upload the correct front image.`;
          } else if (backType && backType !== selectedType) {
            verifiedIdType = null;
            statusMessage =
              "The front and back ID types do not match. Please upload the correct back image again.";
          } else if (
            selectedTypeIsSupported &&
            hasFrontImage &&
            (!hasBackImage || !backType || backType === selectedType)
          ) {
            verifiedIdType = selectedType;
            if (!frontType) {
              statusMessage = hasBackImage
                ? `Both sides are readable. OCR could not confirm the ID type, so the selected ${selectedTypeLabel} type is being used.`
                : `The front is readable. OCR could not confirm its type, so the selected ${selectedTypeLabel} type is being used. Upload the back of the same ID.`;
            } else if (hasBackImage && !backType) {
              statusMessage = `The front was identified as ${selectedTypeLabel}. The readable back does not show a conflicting type.`;
            } else {
              statusMessage = hasBackImage
                ? `Both sides were identified as ${selectedTypeLabel}.`
                : `The front was identified as ${selectedTypeLabel}. Upload the back of the same ID.`;
            }
          } else {
            verifiedIdType = null;
            statusMessage = selectedTypeIsSupported
              ? "Upload a readable front and back of the selected ID type. OCR may not identify every ID, but it must not identify a different type."
              : "Choose the type of ID you will upload or capture.";
          }
          setVerificationStatus(
            "#reviewIdTypeStatus",
            statusMessage,
            Boolean(verifiedIdType),
          );
          setVerificationStatus(
            "#idTypeStatus",
            statusMessage,
            Boolean(verifiedIdType),
          );
          const isSchoolId = verifiedIdType === "school_id";
          if (isSchoolId && !$("#regDob").val().trim()) {
            setErr("#regDobErr", "");
          }
          $("#regDob")
            .prop("required", !isSchoolId)
            .attr("aria-required", isSchoolId ? "false" : "true");
          $("#regDobHelp").text(
            isSchoolId
              ? "Optional for school IDs. If entered, use MM/DD/YYYY or YYYY-MM-DD."
              : "Required. Enter MM/DD/YYYY or YYYY-MM-DD if the ID does not show your birth date.",
          );
          $("#regDob").attr("aria-describedby", "regDobHelp");
          updateIdCaptureAvailability();
        };
        $("#idTypeSelect").on("change", function () {
          verificationGeneration++;
          terminateOcrWorkers();
          releaseIdCamera();
          updateIdentityDocumentType();
        });

        const showProcessedIdDetails = () => {
          if (
            !idSideFields.front ||
            !idSideFields.back ||
            !idImageHashes.front ||
            !idImageHashes.back ||
            !idImageUrls.front ||
            !idImageUrls.back
          ) {
            return false;
          }
          idExtractedFields = {
            fullName:
              idSideFields.front.fullName || idSideFields.back.fullName,
            dateOfBirth:
              idSideFields.front.dateOfBirth ||
              idSideFields.back.dateOfBirth,
          };
          updateIdentityDocumentType();
          if (!verifiedIdType) {
            setVerificationStatus(
              "#idProcessStatus",
              "The front and back ID types could not both be verified. Please upload the correct back image again.",
            );
            setIdCaptureSide("back");
            setVerificationStep(1);
            return false;
          }
          $("#reviewFrontIdPreview").attr("src", idImageUrls.front);
          $("#reviewBackIdPreview").attr("src", idImageUrls.back);
          $("#reviewIdPreviewWrap").removeClass("d-none");
          applyExtractedName(idExtractedFields.fullName);
          applyExtractedValue("#regDob", idExtractedFields.dateOfBirth);
          const missingFields = [
            !idExtractedFields.fullName && "full name",
            verifiedIdType !== "school_id" &&
              !idExtractedFields.dateOfBirth &&
              "date of birth",
          ].filter(Boolean);
          const missingMessage = missingFields.length
            ? `OCR could not read ${missingFields.join(", ")}. Enter those fields manually to continue; you can retake a clearer image if needed.`
            : "";
          setVerificationStatus(
            "#idProcessStatus",
            missingMessage ||
              "Both sides were processed and your details were filled in automatically.",
            !missingFields.length,
          );
          setVerificationStatus(
            "#reviewIdStatus",
            missingMessage ||
              (verifiedIdType === "school_id"
                ? "Full name was filled in automatically. Enter your email address before continuing."
                : "Full name and date of birth were filled in automatically."),
            !missingFields.length,
          );
          setVerificationStep(2);
          return true;
        };

        const processIdImage = async (file) => {
          const side = idCaptureSide;
          if (processingIdSides.has(side)) return;
          const selectedType = $("#idTypeSelect").val();
          if (
            !identityDocumentTypes.some(
              (documentType) =>
                documentType.value === selectedType,
            )
          ) {
            setVerificationStatus(
              "#idTypeStatus",
              "Choose the type of ID before uploading or capturing its image.",
            );
            $("#idTypeSelect").trigger("focus");
            $("#idImage").val("");
            return;
          }
          const frontType = idSideFields.front?.documentType;
          if (side === "back" && frontType && frontType !== selectedType) {
            updateIdentityDocumentType();
            $("#idImage").val("");
            return;
          }
          const generation = ++verificationGeneration;
          terminateOcrWorkers();
          releaseIdCamera();
          releaseCamera();
          updateIdSideValidationErrors();
          setVerificationStep(1);
          if (!file) {
            setVerificationStatus("#idProcessStatus", "");
            return;
          }
          if (!$("#verificationConsent").prop("checked")) {
            $("#idImage").val("");
            setVerificationStatus(
              "#idProcessStatus",
              "Consent is required before processing the ID image.",
            );
            return;
          }
          if (
            !["image/jpeg", "image/png", "image/webp"].includes(file.type) ||
            file.size > maxIdentityImageBytes
          ) {
            $("#idImage").val("");
            setVerificationStatus(
              "#idProcessStatus",
              "Choose a JPEG, PNG, or WebP image no larger than 10 MB.",
            );
            return;
          }
          if (!window.Tesseract) {
            $("#idImage").val("");
            setVerificationStatus(
              "#idProcessStatus",
              "OCR could not start because its library did not load. Check your internet connection and reload.",
            );
            return;
          }

          const previewUrl = URL.createObjectURL(file);
          processingIdSides.add(side);
          $("#retakeIdFrontButton, #retakeIdBackButton").prop(
            "disabled",
            true,
          );
          $("#idImage, #startIdCameraButton").prop("disabled", true);
          let keepPreview = false;
          $("#idPreview").attr("src", previewUrl);
          $("#idPreviewWrap").removeClass("d-none");
          setLoadingStatus(
            "#idProcessStatus",
            side === "front"
              ? "Reading the front of the ID and checking for its face…"
              : "Reading the back of the ID…",
          );
          let worker;
          try {
            const imageHash = await hashIdImage(file);
            const otherSide = side === "front" ? "back" : "front";
            if (imageHash === idImageHashes[otherSide]) {
              throw new Error(
                "The same image cannot be used for both sides. Upload or capture the other side of your ID.",
              );
            }
            worker = await Tesseract.createWorker("eng", 1, {
              workerPath:
                "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js",
              corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0",
              langPath:
                "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int",
            });
            activeOcrWorkers.add(worker);
            if (
              generation !== verificationGeneration ||
              !$("#verificationConsent").prop("checked")
            ) {
              return;
            }
            const idPreview = $("#idPreview").get(0);
            if (!idPreview.complete) await idPreview.decode();
            const recognizedPasses = await readIdText(
              worker,
              createOcrImageCanvases(idPreview),
            );
            if (
              generation !== verificationGeneration ||
              !$("#verificationConsent").prop("checked")
            ) {
              return;
            }
            const ocrConfidence = Math.max(
              0,
              ...recognizedPasses.map((pass) => pass.confidence),
            );
            if (ocrConfidence < 30) {
              throw new Error(
                "OCR could not confidently read this side. Upload a clearer image.",
              );
            }
            const parsedPasses = recognizedPasses.map((pass) =>
              extractIdFields(pass.text),
            );
            const fields = {
              fullName:
                parsedPasses.find((pass) => pass.fullName)?.fullName || "",
              dateOfBirth:
                parsedPasses.find((pass) => pass.dateOfBirth)?.dateOfBirth ||
                "",
            };
            const documentType = detectIdentityDocumentTypeFromPasses(
              recognizedPasses,
              side === "back" ? 55 : 30,
            );
            if (documentType && documentType !== selectedType) {
              throw new Error(
                `This image appears to be a ${getIdentityDocumentTypeLabel(documentType)}, not the selected ${getIdentityDocumentTypeLabel(selectedType)}.`,
              );
            }
            if (side === "front") {
              const descriptor = await recognizeFace(idPreview);
              if (
                generation !== verificationGeneration ||
                !$("#verificationConsent").prop("checked")
              ) {
                return;
              }
              const facePositionMessage = getFacePositionMessage(
                descriptor.box,
                idPreview.naturalWidth,
                idPreview.naturalHeight,
              );
              if (facePositionMessage) {
                throw new Error(
                  `The face in the front of the ID is too small or partly outside the frame. ${facePositionMessage}`,
                );
              }
              idFaceDescriptor = descriptor.descriptor;
              clearIdentityExtractedValues();
              idExtractedFields = null;
              faceVerified = false;
              verifiedFaceDescriptor = null;
              clearCapturedSelfie();
              clearVerificationResult();
            }
            clearIdSidePreview(side);
            idImageHashes[side] = imageHash;
            idImageFiles[side] = file;
            idSideFields[side] = {
              ...fields,
              text: recognizedPasses.map((pass) => pass.text).join("\n"),
              documentType,
            };
            idImageUrls[side] = previewUrl;
            if (side === "front") {
              setErr("#regNameErr", "");
              setVerificationStatus("#reviewIdStatus", "");
              setVerificationStatus("#reviewIdTypeStatus", "");
              setVerificationStatus("#idTypeStatus", "");
            } else {
              setVerificationStatus("#reviewIdTypeStatus", "");
              setVerificationStatus("#idTypeStatus", "");
            }
            updateIdSideValidationErrors();
            keepPreview = true;
            updateIdCaptureAvailability();
            if (side === "front") {
              updateIdentityDocumentType();
              $("#retakeIdFrontButton").removeClass("d-none");
              setIdCaptureSide("back");
              if (showProcessedIdDetails()) {
                $("#retakeIdBackButton").removeClass("d-none");
                return;
              }
              const frontStatus = documentType
                ? `Front identified as ${getIdentityDocumentTypeLabel(documentType)}.`
                : `Front is readable. OCR could not confirm the ID type, so the selected ${getIdentityDocumentTypeLabel(selectedType)} type will be used.`;
              setVerificationStatus(
                "#idProcessStatus",
                `${frontStatus} Now capture or upload the back of the same ID.`,
                true,
              );
              setVerificationStatus(
                "#idCameraStatus",
                "Front captured. The camera will capture the back next.",
                true,
              );
              return;
            }
            $("#retakeIdBackButton").removeClass("d-none");
            showProcessedIdDetails();
          } catch (error) {
            if (generation !== verificationGeneration) return;
            updateIdSideValidationErrors();
            setVerificationStatus(
              "#idProcessStatus",
              error && error.message
                ? `ID could not be read or checked: ${error.message}`
                : "ID could not be read. Try a sharper, well-lit image.",
            );
          } finally {
            processingIdSides.delete(side);
            $("#retakeIdFrontButton, #retakeIdBackButton").prop(
              "disabled",
              false,
            );
            updateIdCaptureAvailability();
            if (worker && activeOcrWorkers.delete(worker))
              await worker.terminate();
            if (!keepPreview) {
              URL.revokeObjectURL(previewUrl);
              if ($("#idPreview").attr("src") === previewUrl) {
                $("#idPreview").removeAttr("src");
                $("#idPreviewWrap").addClass("d-none");
              }
            }
            if (generation === verificationGeneration) $("#idImage").val("");
          }
        };

        $("#idImage").on("change", function () {
          const file = this.files && this.files[0];
          if (file) processIdImage(file);
        });
        $("#retakeIdFrontButton").on("click", function () {
          releaseIdCamera();
          clearIdSidePreview("front");
          idImageHashes.front = null;
          idImageFiles.front = null;
          idFaceDescriptor = null;
          verifiedIdType = null;
          idSideFields.front = null;
          idExtractedFields = null;
          faceVerified = false;
          verifiedFaceDescriptor = null;
          clearCapturedSelfie();
          clearIdentityExtractedValues();
          setErr("#regNameErr", "");
          setErr("#regDobErr", "");
          updateIdSideValidationErrors();
          setVerificationStatus("#reviewIdStatus", "");
          setVerificationStatus("#reviewIdTypeStatus", "");
          setVerificationStatus("#idTypeStatus", "");
          updateIdentityDocumentType();
          setVerificationStatus("#idProcessStatus", "");
          setVerificationStatus("#idCameraStatus", "");
          clearVerificationResult();
          setIdCaptureSide("front");
          $(this).addClass("d-none");
          setVerificationStep(1);
        });
        $("#retakeIdBackButton").on("click", function () {
          releaseIdCamera();
          clearIdSidePreview("back");
          idImageHashes.back = null;
          idImageFiles.back = null;
          idSideFields.back = null;
          verifiedIdType = null;
          idExtractedFields = idSideFields.front
            ? {
                fullName: idSideFields.front.fullName,
                dateOfBirth: idSideFields.front.dateOfBirth,
              }
            : null;
          updateIdSideValidationErrors();
          setVerificationStatus("#reviewIdTypeStatus", "");
          updateIdentityDocumentType();
          setVerificationStatus("#idProcessStatus", "");
          setVerificationStatus("#idCameraStatus", "");
          setIdCaptureSide("back");
          $(this).addClass("d-none");
          setVerificationStep(1);
        });

        $("#startIdCameraButton").on("click", async function () {
          if (!$("#verificationConsent").prop("checked")) {
            setVerificationStatus(
              "#idCameraStatus",
              "Consent is required before capturing an ID image.",
            );
            return;
          }
          if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            setVerificationStatus(
              "#idCameraStatus",
              "Camera access is unavailable. Open this page on HTTPS or localhost in a supported browser.",
            );
            return;
          }
          if (
            !identityDocumentTypes.some(
              (documentType) =>
                documentType.value === $("#idTypeSelect").val(),
            )
          ) {
            setVerificationStatus(
              "#idTypeStatus",
              "Choose the type of ID before capturing its image.",
            );
            $("#idTypeSelect").trigger("focus");
            return;
          }
          $(this).prop("disabled", true);
          const cameraGeneration = verificationGeneration;
          setLoadingStatus("#idCameraStatus", "Requesting camera access…");
          try {
            const stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {
                facingMode: { ideal: "environment" },
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
            });
            if (
              cameraGeneration !== verificationGeneration ||
              !$("#verificationConsent").prop("checked") ||
              currentVerificationStep !== 1
            ) {
              stream.getTracks().forEach((track) => track.stop());
              return;
            }
            idCameraStream = stream;
            const video = $("#idCaptureVideo").get(0);
            video.srcObject = stream;
            await video.play();
            await waitForVideoFrame(video, stream);
            if (
              cameraGeneration !== verificationGeneration ||
              currentVerificationStep !== 1
            ) {
              releaseIdCamera();
              return;
            }
            $("#idCaptureVideo").removeClass("d-none");
            $("#startIdCameraButton").addClass("d-none");
            $("#captureIdButton").removeClass("d-none").prop("disabled", false);
            setVerificationStatus(
              "#idCameraStatus",
              `Position the full ${idCaptureSide} of the ID inside the frame, then capture it.`,
              true,
            );
          } catch (error) {
            releaseIdCamera();
            setVerificationStatus(
              "#idCameraStatus",
              error && error.name === "NotAllowedError"
                ? "Camera permission was denied. Allow camera access and try again."
                : error && error.name === "NotFoundError"
                  ? "No camera was found. Connect a camera and try again."
                  : error && error.message
                    ? `Could not start the ID camera: ${error.message}`
                    : "Could not start the camera. Check that it is connected and not in use by another app.",
            );
          } finally {
            updateIdCaptureAvailability();
          }
        });

        $("#captureIdButton").on("click", async function () {
          if (!idCameraStream) return;
          $(this).prop("disabled", true);
          const video = $("#idCaptureVideo").get(0);
          const canvas = document.createElement("canvas");
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          if (!canvas.width || !canvas.height) {
            setVerificationStatus(
              "#idCameraStatus",
              "The camera is not ready yet. Wait for the preview and try again.",
            );
            $("#captureIdButton").prop("disabled", false);
            return;
          }
          canvas.getContext("2d").drawImage(video, 0, 0);
          try {
            const image = await new Promise((resolve, reject) => {
              canvas.toBlob(
                (blob) => {
                  if (blob) resolve(blob);
                  else reject(new Error("The camera image could not be created."));
                },
                "image/jpeg",
                0.92,
              );
            });
            releaseIdCamera();
            await processIdImage(
              new File([image], "id-camera-capture.jpg", {
                type: "image/jpeg",
              }),
            );
          } catch (error) {
            setVerificationStatus(
              "#idCameraStatus",
              error && error.message
                ? `Could not capture the ID: ${error.message}`
                : "Could not capture the ID. Try again.",
            );
            $("#captureIdButton").prop("disabled", false);
          } finally {
            canvas.width = 0;
            canvas.height = 0;
          }
        });

        const captureStableSelfie = async () => {
          if (
            selfieCaptureInProgress ||
            !cameraStream ||
            !idFaceDescriptor ||
            currentVerificationStep !== 3
          ) {
            return;
          }
          selfieCaptureInProgress = true;
          $("#captureFaceButton").prop("disabled", true).text("Capturing selfie…");
          setVerificationStatus(
            "#faceLiveStatus",
            "Checking your selfie…",
            true,
          );
          const captureGeneration = verificationGeneration;
          clearCapturedSelfie();
          let capturedFrame;
          try {
            const video = $("#faceVideo").get(0);
            if (
              !cameraStream
                .getVideoTracks()
                .some((track) => track.readyState === "live") ||
              video.readyState < 2 ||
              !video.videoWidth ||
              !video.videoHeight
            ) {
              throw new Error(
                "Wait for an active camera frame before capturing.",
              );
            }
            capturedFrame = $("#selfiePreview").get(0);
            capturedFrame.width = video.videoWidth;
            capturedFrame.height = video.videoHeight;
            capturedFrame
              .getContext("2d")
              .drawImage(
                video,
                0,
                0,
                capturedFrame.width,
                capturedFrame.height,
              );
            const result = await recognizeFace(capturedFrame);
            if (
              captureGeneration !== verificationGeneration ||
              !$("#verificationConsent").prop("checked") ||
              currentVerificationStep !== 3
            ) {
              capturedFrame.width = 0;
              capturedFrame.height = 0;
              return;
            }
            const positionMessage = getFacePositionMessage(
              result.box,
              capturedFrame.width,
              capturedFrame.height,
              true,
            );
            if (positionMessage) {
              capturedFrame.width = 0;
              capturedFrame.height = 0;
              stableFace = { samples: 0, box: null, since: 0 };
              setVerificationStatus(
                "#faceLiveStatus",
                `${positionMessage} Recenter your face to restart auto capture.`,
                true,
              );
              return;
            }
            capturedSelfieCanvas = capturedFrame;
            capturedSelfieDescriptor = result.descriptor;
            $("#selfiePreviewWrap").removeClass("d-none");
            setVerificationStatus(
              "#faceLiveStatus",
              "Selfie captured. Review it, then continue to verify.",
              true,
            );
            setVerificationStep(4);
          } catch (error) {
            if (capturedFrame) {
              capturedFrame.width = 0;
              capturedFrame.height = 0;
            }
            stableFace = { samples: 0, box: null, since: 0 };
            releaseCamera();
            setVerificationStatus(
              "#faceLiveStatus",
              error && error.message
                ? `Selfie could not be checked: ${error.message}`
                : "Selfie could not be checked. Try again in better lighting.",
            );
          } finally {
            selfieCaptureInProgress = false;
            if (currentVerificationStep === 3 && cameraStream) {
              $("#captureFaceButton")
                .prop("disabled", true)
                .text("Auto capture");
            }
          }
        };

        const monitorFaceGuide = async () => {
          if (!cameraStream || currentVerificationStep !== 3) return;
          if (faceMonitorBusy || selfieCaptureInProgress) {
            faceMonitorTimer = setTimeout(monitorFaceGuide, 50);
            return;
          }
          faceMonitorBusy = true;
          try {
            const video = $("#faceVideo").get(0);
            if (
              video.readyState < 2 ||
              !video.videoWidth ||
              !video.videoHeight
            ) {
              stableFace = { samples: 0, box: null, since: 0 };
              $("#captureFaceButton")
                .prop("disabled", true)
                .text("Auto capture");
              setVerificationStatus(
                "#faceLiveStatus",
                "Waiting for a usable camera frame…",
              );
              return;
            }
            const detections = await faceapi
              .detectAllFaces(
                video,
                new faceapi.SsdMobilenetv1Options({ minConfidence: 0.4 }),
              )
              .withFaceLandmarks();
            if (
              !cameraStream ||
              currentVerificationStep !== 3 ||
              !$("#verificationConsent").prop("checked")
            ) {
              return;
            }
            if (detections.length !== 1) {
              stableFace = { samples: 0, box: null, since: 0 };
              $("#faceGuide").removeClass("is-aligned");
              $("#captureFaceButton")
                .prop("disabled", true)
                .text("Auto capture");
              setVerificationStatus(
                "#faceLiveStatus",
                detections.length === 0
                  ? "Move into the oval and face the camera."
                  : "Only one face should be visible. Ask others to step out of frame.",
              );
              return;
            }
            const box = detections[0].detection.box;
            const positionMessage = getFacePositionMessage(
              box,
              video.videoWidth,
              video.videoHeight,
              true,
            );
            if (positionMessage) {
              stableFace = { samples: 0, box: null, since: 0 };
              $("#faceGuide").removeClass("is-aligned");
              $("#captureFaceButton")
                .prop("disabled", true)
                .text("Auto capture");
              setVerificationStatus(
                "#faceLiveStatus",
                positionMessage,
                true,
              );
              return;
            }
            $("#faceGuide").addClass("is-aligned");
            const currentBox = {
              centerX: (box.x + box.width / 2) / video.videoWidth,
              centerY: (box.y + box.height / 2) / video.videoHeight,
              width: box.width / video.videoWidth,
              height: box.height / video.videoHeight,
            };
            const previousBox = stableFace.box;
            const stable =
              previousBox &&
              Math.abs(currentBox.centerX - previousBox.centerX) <= 0.025 &&
              Math.abs(currentBox.centerY - previousBox.centerY) <= 0.025 &&
              Math.abs(currentBox.width - previousBox.width) <= 0.06 &&
              Math.abs(currentBox.height - previousBox.height) <= 0.06;
            if (stable) {
              stableFace.samples++;
            } else {
              stableFace = {
                samples: 1,
                box: currentBox,
                since: Date.now(),
              };
            }
            stableFace.box = currentBox;
            $("#captureFaceButton")
              .prop("disabled", true)
              .text("Auto capture");
            const stableDuration = Date.now() - stableFace.since;
            if (stableFace.samples >= 8 && stableDuration >= selfieAutoCaptureDelayMs) {
              await captureStableSelfie();
            } else {
              const remainingSeconds = Math.max(
                1,
                Math.ceil(
                  (selfieAutoCaptureDelayMs - stableDuration) / 1000,
                ),
              );
              setVerificationStatus(
                "#faceLiveStatus",
                `Face centered. Hold still; auto capturing in ${remainingSeconds}…`,
                true,
              );
            }
          } catch (error) {
            releaseCamera();
            setVerificationStatus(
              "#faceLiveStatus",
              error && error.message
                ? `Could not check the camera image: ${error.message}`
                : "Could not check the camera image. Restart the camera and try again.",
            );
          } finally {
            faceMonitorBusy = false;
            if (cameraStream && currentVerificationStep === 3) {
              faceMonitorTimer = setTimeout(monitorFaceGuide, 50);
            }
          }
        };

        $("#continueToSelfieButton").on("click", function (event) {
          event.preventDefault();
          idSidesValidationAttempted = true;
          const missingIdSides = updateIdSideValidationErrors();
          if (!$("#verificationConsent").prop("checked")) {
            setVerificationStatus(
              "#idProcessStatus",
              "Consent is required before continuing.",
            );
            setVerificationStep(1);
            focusField("#verificationConsent");
            return;
          }
          if (
            missingIdSides.frontMissing ||
            missingIdSides.backMissing ||
            missingIdSides.duplicate ||
            missingIdSides.typeMismatch
          ) {
            setVerificationStatus(
              "#idProcessStatus",
              missingIdSides.typeMismatch
                ? "The front and back ID types do not match. Please upload the correct back image again."
                : missingIdSides.duplicate
                ? "The front and back must be different images. Replace the back image before continuing."
                : "Capture or upload both the front and back of a readable ID before continuing.",
            );
            setVerificationStep(1);
            setIdCaptureSide(
              missingIdSides.frontMissing ? "front" : "back",
            );
            focusField("#idImage");
            return;
          }
          if (!idFaceDescriptor) {
            setVerificationStatus(
              "#idProcessStatus",
              "The front of your ID must include a readable face before continuing.",
            );
            setVerificationStep(1);
            setIdCaptureSide("front");
            focusField("#idImage");
            return;
          }
          if (
            !identityDocumentTypes.some(
              (documentType) => documentType.value === verifiedIdType,
            )
          ) {
            updateIdentityDocumentType();
            setVerificationStep(1);
            focusField("#idTypeSelect");
            return;
          }
          if (!validateIdentityDetails()) {
            setVerificationStep(2);
            focusFirstInvalidField([
              "#regLastName",
              "#regFirstName",
              "#regEmail",
              "#regDob",
            ]);
            return;
          }
          clearCapturedSelfie();
          stableFace = { samples: 0, box: null, since: 0 };
          setVerificationStatus(
            "#faceLiveStatus",
            "Start your camera when you’re ready.",
          );
          setVerificationStep(3);
        });
        $("[data-step-back]").on("click", function () {
          const destination = Number(this.dataset.stepBack);
          if (destination === 3) {
            clearCapturedSelfie();
            faceVerified = false;
            verifiedFaceDescriptor = null;
            stableFace = { samples: 0, box: null, since: 0 };
            setVerificationStatus(
              "#faceLiveStatus",
              "Start your camera to retake your selfie.",
            );
          }
          if (destination === 1) {
            setVerificationStep(1);
            $("#idImage").trigger("focus");
          } else {
            setVerificationStep(destination);
          }
        });

        $("#startCameraButton").on("click", async function () {
          if (!$("#verificationConsent").prop("checked") || !idFaceDescriptor) {
            setVerificationStatus(
              "#faceLiveStatus",
              "Upload and review a readable ID before starting the selfie check.",
            );
            return;
          }
          if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            setVerificationStatus(
              "#faceLiveStatus",
              "Camera access is unavailable. Open this page on HTTPS or localhost in a supported browser.",
            );
            return;
          }
          $(this).prop("disabled", true);
          const cameraGeneration = verificationGeneration;
          setLoadingStatus(
            "#faceLiveStatus",
            "Loading the face check and requesting camera access…",
          );
          try {
            await loadFaceModels();
            if (
              cameraGeneration !== verificationGeneration ||
              !$("#verificationConsent").prop("checked") ||
              currentVerificationStep !== 3
            ) {
              return;
            }
            const stream = await navigator.mediaDevices.getUserMedia({
              audio: false,
              video: {
                facingMode: "user",
                width: { ideal: 1280 },
                height: { ideal: 720 },
              },
            });
            if (
              cameraGeneration !== verificationGeneration ||
              !$("#verificationConsent").prop("checked") ||
              currentVerificationStep !== 3
            ) {
              stream.getTracks().forEach((track) => track.stop());
              return;
            }
            cameraStream = stream;
            const video = $("#faceVideo").get(0);
            video.srcObject = cameraStream;
            await video.play();
            await waitForVideoFrame(video, stream);
            if (
              cameraGeneration !== verificationGeneration ||
              !$("#verificationConsent").prop("checked") ||
              currentVerificationStep !== 3
            ) {
              releaseCamera();
              return;
            }
            $("#faceVideo, #faceGuide").removeClass("d-none");
            $("#startCameraButton").addClass("d-none");
            $("#captureFaceButton")
              .removeClass("d-none")
              .prop("disabled", true)
              .text("Auto capture");
            stableFace = { samples: 0, box: null, since: 0 };
            setVerificationStatus(
              "#faceLiveStatus",
              "Position your face inside the oval.",
            );
            monitorFaceGuide();
          } catch (error) {
            releaseCamera();
            setVerificationStatus(
              "#faceLiveStatus",
              error && error.name === "NotAllowedError"
                ? "Camera permission was denied. Allow camera access and try again."
                : error && error.name === "NotFoundError"
                  ? "No camera was found. Connect a camera and try again."
                  : error && error.message
                    ? `Could not start the face check: ${error.message}`
                    : "Could not start the camera. Check that it is connected and not in use by another app.",
            );
          } finally {
            $("#startCameraButton").prop(
              "disabled",
              !$("#verificationConsent").prop("checked") || !idFaceDescriptor,
            );
          }
        });

        $("#verifyIdentityButton").on("click", async function () {
          if (
            !$("#verificationConsent").prop("checked") ||
            !isValidFaceDescriptor(idFaceDescriptor) ||
            !isValidFaceDescriptor(capturedSelfieDescriptor)
          ) {
            faceVerified = false;
            verifiedFaceDescriptor = null;
            showVerificationResult(
              false,
              "The ID or selfie is no longer available. Retake the selfie and try again.",
            );
            setVerificationStep(5);
            return;
          }
          $(this).prop("disabled", true);
          faceVerified = false;
          verifiedFaceDescriptor = null;
          const verificationAttemptGeneration = verificationGeneration;
          setLoadingStatus(
            "#faceProcessStatus",
            "Comparing the selfie with the face on your ID…",
          );
          try {
            await loadFaceModels();
            if (
              verificationAttemptGeneration !== verificationGeneration ||
              !$("#verificationConsent").prop("checked")
            ) {
              return;
            }
            const distance = faceapi.euclideanDistance(
              idFaceDescriptor,
              capturedSelfieDescriptor,
            );
            const faceMatchThreshold = 0.6;
            faceVerified = distance <= faceMatchThreshold;
            if (faceVerified) {
              verifiedFaceDescriptor = Array.from(capturedSelfieDescriptor);
              showVerificationResult(
                true,
                `The face match passed (distance ${distance.toFixed(3)}, limit ${faceMatchThreshold}). Automatic capture does not prove liveness; production use requires additional anti-spoofing protection.`,
              );
              clearCapturedSelfie();
            } else {
              verifiedFaceDescriptor = null;
              showVerificationResult(
                false,
                `The selfie did not match the face on the ID (distance ${distance.toFixed(3)}, limit ${faceMatchThreshold}). Registration is blocked. Check that the ID is yours, use a clear ID portrait, and retake your selfie in good lighting.`,
              );
              clearCapturedSelfie();
            }
          } catch (error) {
            if (verificationAttemptGeneration !== verificationGeneration)
              return;
            faceVerified = false;
            verifiedFaceDescriptor = null;
            showVerificationResult(
              false,
              error && error.message
                ? `The face comparison could not be completed: ${error.message}`
                : "The face comparison could not be completed. Check your connection and try again.",
            );
            clearCapturedSelfie();
          } finally {
            $(this).prop("disabled", false);
            setVerificationStep(5);
          }
        });

        $("#retrySelfieButton").on("click", function () {
          faceVerified = false;
          verifiedFaceDescriptor = null;
          clearCapturedSelfie();
          stableFace = { samples: 0, box: null, since: 0 };
          clearVerificationResult();
          setVerificationStatus(
            "#faceLiveStatus",
            "Start your camera to retake your selfie.",
          );
          setVerificationStep(3);
        });
        $("#editRegistrationEmailButton").on("click", function () {
          setVerificationStep(2);
          focusField("#regEmail");
        });
        $("#registerForm").on("submit", async function (e) {
          e.preventDefault();
          if (processingIdSides.size) {
            setVerificationStatus(
              "#idProcessStatus",
              "Please wait for the ID image check to finish before continuing.",
            );
            setVerificationStep(1);
            return;
          }
          idSidesValidationAttempted = true;
          const invalidIdSides = updateIdSideValidationErrors();
          if (
            invalidIdSides.frontMissing ||
            invalidIdSides.backMissing ||
            invalidIdSides.duplicate ||
            invalidIdSides.typeMismatch
          ) {
            setVerificationStatus(
              "#idProcessStatus",
              invalidIdSides.typeMismatch
                ? "The front and back ID types do not match. Please upload the correct back image again."
                : invalidIdSides.duplicate
                ? "The front and back must be different images. Replace the back image before creating your account."
                : "Process both sides of your ID before creating your account.",
            );
            setVerificationStep(1);
            setIdCaptureSide(
              invalidIdSides.frontMissing ? "front" : "back",
            );
            focusField("#idImage");
            return;
          }
          if (
            !identityDocumentTypes.some(
              (documentType) => documentType.value === verifiedIdType,
            )
          ) {
            updateIdentityDocumentType();
            setVerificationStep(1);
            $("#idTypeSelect").trigger("focus");
            return;
          }
          if (
            !faceVerified ||
            !isValidFaceDescriptor(verifiedFaceDescriptor) ||
            !$("#verificationConsent").prop("checked")
          ) {
            faceVerified = false;
            verifiedFaceDescriptor = null;
            setVerificationStep(5);
            showVerificationResult(
              false,
              "Complete the ID and live-selfie check successfully before creating an account.",
            );
            return;
          }
          if (!validateIdentityDetails()) {
            setVerificationStep(2);
            focusFirstInvalidField([
              "#regLastName",
              "#regFirstName",
              "#regEmail",
              "#regDob",
            ]);
            return;
          }
          const nameParts = getRegistrationNameParts();
          const name = getRegistrationFullName(),
            user = $("#regUser").val().trim(),
            channel = getVerificationChannel(),
            contact = getVerificationContact(),
            emailInput = String($("#regEmail").val() || "").trim(),
            email = normalizeRegistrationEmail(emailInput);
          const pass = $("#regPassword").val(),
            conf = $("#regConfirm").val();
          let ok = true;
          if (
            !nameParts.lastName ||
            !nameParts.firstName ||
            !isValidRegistrationName(name)
          ) {
            setErr(
              "#regNameErr",
              !nameParts.lastName || !nameParts.firstName
                ? "Last name and first name are required."
                : "Enter a valid name using letters and common name separators.",
            );
            ok = false;
          } else setErr("#regNameErr", "");
          if (!emailInput) {
            setErr("#regEmailErr", "Enter your email address.");
            ok = false;
          } else if (!email) {
            setErr("#regEmailErr", emailAddressError);
            ok = false;
          } else setErr("#regEmailErr", "");
          if (!user) {
            setErr("#regUserErr", "Username / Name is required.");
            ok = false;
          } else {
            try {
              if (!(await window.DJSALON_AUTH.usernameAvailable(user))) {
                setErr("#regUserErr", "That username / name is already taken.");
                ok = false;
              } else {
                setErr("#regUserErr", "");
              }
            } catch {
              setErr(
                "#regUserErr",
                "Could not verify username availability. Check your connection and try again.",
              );
              return;
            }
          }
          if (!pass) {
            setErr("#regPassErr", "Password is required.");
            ok = false;
          } else if (pass.length < 8) {
            setErr("#regPassErr", "Password must be at least 8 characters.");
            ok = false;
          } else setErr("#regPassErr", "");
          if (pass && pass !== conf) {
            setErr("#regConfErr", "Password not match");
            ok = false;
          } else if (!conf) {
            setErr("#regConfErr", "Please confirm your password.");
            ok = false;
          } else setErr("#regConfErr", "");
          if (!ok) return;
          if (
            !contactVerification.verificationToken ||
            contactVerification.channel !== channel ||
            contactVerification.contact !== contact
          ) {
            setContactVerificationStatus(
              "Verify your email address before creating an account.",
            );
            updateContactVerificationControls();
            $("#sendVerificationCodeButton").trigger("focus");
            return;
          }
          const verificationToken =
            contactVerification.verificationToken;
          const submitButton = $("#registerSubmitButton");
          submitButton.prop("disabled", true).text("Creating account...");
          const nu = {
            username: user,
            password: pass,
            role: "Guest",
            name: name,
            phone: null,
            email: email,
            verificationChannel: channel,
            dateOfBirth: parseDateOfBirth($("#regDob").val()),
            address: $("#regAddress").val().trim(),
            registeredFaceDescriptor: verifiedFaceDescriptor,
            frontIdImageHash: idImageHashes.front,
            backIdImageHash: idImageHashes.back,
            frontIdImage: idImageFiles.front,
            backIdImage: idImageFiles.back,
            identityDocumentType: verifiedIdType,
            identityVerified: true,
            active: true,
          };
          try {
            await window.DJSALON_AUTH.register({ ...nu, verificationToken });
          } catch (error) {
            const errorMessage =
              error && typeof error.message === "string" ? error.message : "";
            if (
              error &&
              /name on the front of your ID/i.test(errorMessage)
            ) {
              setVerificationStatus("#reviewIdStatus", errorMessage);
              setVerificationStep(2);
              focusField("#regLastName");
              submitButton.text("Create Account");
              updateContactVerificationControls();
              return;
            }
            if (
              error &&
              /front and back of your ID do not match/i.test(errorMessage)
            ) {
              setVerificationStatus(
                "#idProcessStatus",
                "The server could not confirm these ID images. Check that both are clear sides of the same ID and that the registration name matches the front. Your uploads have been kept.",
              );
              setVerificationStep(1);
              submitButton.text("Create Account");
              updateContactVerificationControls();
              return;
            }
            if (/\busername\b|\balready taken\b/i.test(errorMessage)) {
              setErr("#regUserErr", "That username / name is already taken.");
              setVerificationStep(2);
              submitButton.text("Create Account");
              updateContactVerificationControls();
              return;
            }
            if (/already uses that email address/i.test(errorMessage)) {
              setErr(
                "#regEmailErr",
                "This email address is already associated with an account.",
              );
              setVerificationStep(2);
              submitButton.text("Create Account");
              updateContactVerificationControls();
              return;
            }
            if (
              /contact verification expired|verified contact does not match/i.test(
                errorMessage,
              )
            ) {
              resetContactVerification(
                "Your contact verification has expired. Request and verify a new code.",
              );
              submitButton.text("Create Account");
              updateContactVerificationControls();
              return;
            }
            submitButton.text("Create Account");
            $("#registrationSaveStatus")
              .text(
                error && error.status >= 400 && error.status < 500
                  ? `Account could not be saved: ${errorMessage}`
                  : "The salon server could not complete registration. Your information is still here; please try again.",
              )
              .removeClass("d-none");
            updateContactVerificationControls();
            return;
          }
          resetVerificationSession();
          window.location.assign("login.php?registered=1");
        });
  window.addEventListener("pagehide", resetVerificationSession);
});
