<?php
session_start();
header("Content-Type: text/html; charset=utf-8");
?>
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>Login - DJ Salon</title>
    <link
      href="https://cdn.jsdelivr.net/npm/bootstrap@5.3.3/dist/css/bootstrap.min.css"
      rel="stylesheet"
    />
    <link
      rel="stylesheet"
      href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.4.0/css/all.min.css"
    />
    <link
      href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700;800&family=Playfair+Display:ital,wght@0,600;0,700;1,600&display=swap"
      rel="stylesheet"
    />
    <link rel="stylesheet" href="style.css" />
    <style>
      body {
        min-height: 100vh;
        padding: 2rem 1rem;
        display: grid;
        place-items: center;
        background:
          linear-gradient(rgba(28, 17, 22, 0.65), rgba(28, 17, 22, 0.82)),
          url("image/login/salon.jpg") center / cover fixed;
      }

      .auth-card {
        width: min(100%, 440px);
        padding: 2rem;
        border: 1px solid rgba(232, 130, 153, 0.25);
        border-radius: var(--radius-lg);
        background: rgba(28, 17, 22, 0.95);
        color: #fff;
        box-shadow: 0 20px 50px rgba(0, 0, 0, 0.3);
      }

      #loginFaceVideo {
        display: block;
        width: 100%;
        height: auto;
        max-height: 320px;
        background: #120b0e;
        object-fit: contain;
      }
    </style>
  </head>
  <body>
    <main class="auth-card">
      <a class="navbar-brand fw-bold text-decoration-none" href="index.php">
        <i class="fa-solid fa-scissors me-2 text-pink"></i>DJ
        <span>Salon</span>
      </a>
      <h1 class="font-heading fs-3 text-pink mt-4 mb-1">Welcome back</h1>
      <p class="small text-white-50 mb-4">Sign in to your salon account.</p>
      <form id="loginForm" novalidate>
        <div class="mb-3">
          <label for="loginUsername" class="form-label small text-white-50 fw-semibold">
            Username / Name
          </label>
          <input
            type="text"
            class="form-control bg-dark text-white border-secondary"
            id="loginUsername"
            autocomplete="username"
            placeholder="Enter username or name"
            required
          />
        </div>
        <div class="mb-3">
          <label for="loginPassword" class="form-label small text-white-50 fw-semibold">
            Password
          </label>
          <input
            type="password"
            class="form-control bg-dark text-white border-secondary"
            id="loginPassword"
            autocomplete="current-password"
            placeholder="Enter password"
            required
          />
        </div>
        <div id="loginAlert" class="alert alert-danger p-2 small d-none" role="alert"></div>
        <button type="submit" class="btn btn-pink w-100 rounded-pill py-2 fw-bold">
          Sign In
        </button>
      </form>
      <section id="customerFaceVerification" class="d-none" aria-labelledby="faceLoginTitle">
        <h2 id="faceLoginTitle" class="font-heading fs-5 text-pink mb-2">
          Verify your identity
        </h2>
        <p class="small text-white-50">
          Follow the prompts to look left and right, then face the
          camera. Face matching starts automatically after the liveness check.
        </p>
        <div class="face-camera-stage" aria-label="Live camera view with face-position guide">
          <video
            id="loginFaceVideo"
            class="d-none"
            autoplay
            muted
            playsinline
          ></video>
          <div id="loginFaceGuide" class="face-guide d-none" aria-hidden="true"></div>
        </div>
        <div id="faceLoginStatus" class="small mb-3" role="status" aria-live="polite"></div>
        <p class="small text-white-50">
          This browser-only liveness check is basic and cannot guarantee protection from video replay.
        </p>
        <p class="small text-warning mb-3">
          Development mode: face login requires a separately enrolled account.
          Starter demo accounts are not enrolled automatically and this relaxed
          threshold is not production-ready biometric authentication.
        </p>
        <div id="faceLoginAlert" class="alert alert-danger p-2 small d-none" role="alert"></div>
        <button
          id="startFaceLoginButton"
          type="button"
          class="btn btn-pink w-100 rounded-pill py-2 fw-bold mb-2"
        >
          Start camera
        </button>
        <button
          id="verifyFaceLoginButton"
          type="button"
          class="btn btn-pink w-100 rounded-pill py-2 fw-bold mb-2"
          disabled
        >
          Verify face now
        </button>
        <button id="backToLoginButton" type="button" class="btn btn-outline-light w-100 rounded-pill py-2">
          Back to login
        </button>
      </section>
      <p class="small text-center text-white-50 mt-4 mb-0">
        New to DJ Salon?
        <a class="text-pink fw-semibold" href="register.php">Create an account</a>
      </p>
      <a class="d-block small text-center text-white-50 mt-3" href="index.php">
        Return to salon
      </a>
    </main>

    <script src="https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/dist/face-api.js"></script>
    <script src="auth.js"></script>
    <script>
      const loginAlert = document.getElementById("loginAlert");
      const loginForm = document.getElementById("loginForm");
      const customerFaceVerification = document.getElementById(
        "customerFaceVerification",
      );
      const faceLoginStatus = document.getElementById("faceLoginStatus");
      const faceLoginAlert = document.getElementById("faceLoginAlert");
      const loginFaceVideo = document.getElementById("loginFaceVideo");
      let pendingAccount = null;
      let loginCameraStream = null;
      let loginCameraSession = 0;
      let livenessModelsLoading = null;
      let recognitionModelsLoading = null;
      let faceMonitorTimer = null;
      let faceMonitorBusy = false;
      let stableFace = { samples: 0, box: null, since: 0 };
      let livenessChallenge = null;
      const livenessCanvas = document.createElement("canvas");
      const livenessContext = livenessCanvas.getContext("2d", {
        willReadFrequently: true,
      });
      const faceModelUrl =
        "https://cdn.jsdelivr.net/npm/@vladmandic/face-api@1.7.15/model";
      // pendingAccount only holds a short-lived server ticket, never face data.
      const hasRegisteredFace = (account) =>
        Boolean(account && typeof account.pendingToken === "string");
      const setFaceStatus = (message, isError = false) => {
        faceLoginStatus.textContent = message;
        faceLoginStatus.classList.toggle("text-danger", isError);
        faceLoginStatus.classList.toggle("text-white-50", !isError);
      };
      const resetLivenessChallenge = () => {
        livenessChallenge = {
          stage: "calibrate",
          yawSamples: [],
          yawBaseline: null,
          firstTurn: null,
          missedFrames: 0,
        };
        stableFace = { samples: 0, box: null, since: 0 };
        document.getElementById("verifyFaceLoginButton").disabled = true;
      };
      const releaseLoginCamera = () => {
        loginCameraSession += 1;
        if (faceMonitorTimer) {
          clearTimeout(faceMonitorTimer);
          faceMonitorTimer = null;
        }
        faceMonitorBusy = false;
        resetLivenessChallenge();
        if (loginCameraStream) {
          loginCameraStream.getTracks().forEach((track) => track.stop());
          loginCameraStream = null;
        }
        loginFaceVideo.srcObject = null;
        loginFaceVideo.style.aspectRatio = "";
        loginFaceVideo.classList.add("d-none");
        document.getElementById("loginFaceGuide").classList.add("d-none");
        document.getElementById("verifyFaceLoginButton").disabled = true;
        const startButton = document.getElementById("startFaceLoginButton");
        startButton.disabled = false;
        startButton.classList.remove("d-none");
      };
      const ensureFaceRuntime = async () => {
        if (!window.faceapi) {
          throw new Error(
            "Face verification library did not load. Check your internet connection and reload.",
          );
        }
        if (faceapi.tf && typeof faceapi.tf.ready === "function") {
          await faceapi.tf.ready();
        }
      };
      const loadLivenessModels = async () => {
        await ensureFaceRuntime();
        if (!livenessModelsLoading) {
          livenessModelsLoading = Promise.all([
            faceapi.nets.tinyFaceDetector.loadFromUri(faceModelUrl),
            faceapi.nets.faceLandmark68Net.loadFromUri(faceModelUrl),
          ]).catch((error) => {
            livenessModelsLoading = null;
            throw error;
          });
        }
        await livenessModelsLoading;
      };
      const loadRecognitionModels = async () => {
        await ensureFaceRuntime();
        if (!recognitionModelsLoading) {
          recognitionModelsLoading = Promise.all([
            faceapi.nets.ssdMobilenetv1.loadFromUri(faceModelUrl),
            faceapi.nets.faceLandmark68Net.loadFromUri(faceModelUrl),
            faceapi.nets.faceRecognitionNet.loadFromUri(faceModelUrl),
          ]).catch((error) => {
            recognitionModelsLoading = null;
            throw error;
          });
        }
        await recognitionModelsLoading;
      };
      const preloadFaceModels = () => {
        void loadLivenessModels().catch(() => {});
        void loadRecognitionModels().catch(() => {});
      };
      const waitForVideoFrame = async (video, stream) => {
        if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
          return;
        }
        await new Promise((resolve, reject) => {
          let settled = false;
          const finish = (callback, value) => {
            if (settled) return;
            settled = true;
            clearTimeout(timeoutId);
            video.removeEventListener("loadeddata", checkReady);
            video.removeEventListener("canplay", checkReady);
            callback(value);
          };
          const checkReady = () => {
            if (
              !stream
                .getVideoTracks()
                .some((track) => track.readyState === "live")
            ) {
              finish(
                reject,
                new Error("The camera stopped before providing an image."),
              );
              return;
            }
            if (video.readyState >= 2 && video.videoWidth && video.videoHeight) {
              finish(resolve);
            }
          };
          const timeoutId = setTimeout(() => {
            finish(
              reject,
              new Error("The camera did not produce a usable video frame."),
            );
          }, 5000);
          video.addEventListener("loadeddata", checkReady);
          video.addEventListener("canplay", checkReady);
          checkReady();
        });
      };
      const drawVideoFrame = (canvas, context, maxWidth = 0) => {
        const videoWidth = loginFaceVideo.videoWidth;
        const videoHeight = loginFaceVideo.videoHeight;
        if (!videoWidth || !videoHeight || !context) return false;
        const scale =
          maxWidth > 0 && videoWidth > maxWidth ? maxWidth / videoWidth : 1;
        const width = Math.max(1, Math.round(videoWidth * scale));
        const height = Math.max(1, Math.round(videoHeight * scale));
        if (canvas.width !== width || canvas.height !== height) {
          canvas.width = width;
          canvas.height = height;
        }
        context.drawImage(loginFaceVideo, 0, 0, width, height);
        return true;
      };
      const getFacePose = (landmarks) => {
        const points = landmarks && landmarks.positions;
        if (!points || points.length < 48) {
          throw new Error(
            "Face landmarks are unavailable. Reload the page and try again.",
          );
        }
        const leftEyeCenter = {
          x: (points[36].x + points[39].x) / 2,
          y: (points[36].y + points[39].y) / 2,
        };
        const rightEyeCenter = {
          x: (points[42].x + points[45].x) / 2,
          y: (points[42].y + points[45].y) / 2,
        };
        const eyeSpan = rightEyeCenter.x - leftEyeCenter.x;
        if (eyeSpan <= 1) {
          return null;
        }
        const nosePosition =
          (points[30].x - leftEyeCenter.x) / eyeSpan;
        return { nosePosition };
      };
      const monitorLoginFace = async () => {
        const verifyButton = document.getElementById("verifyFaceLoginButton");
        if (
          !loginCameraStream ||
          !livenessChallenge ||
          livenessChallenge.stage === "complete"
        ) {
          return;
        }
        if (faceMonitorBusy) {
          faceMonitorTimer = setTimeout(monitorLoginFace, 50);
          return;
        }
        faceMonitorBusy = true;
        try {
          if (
            loginFaceVideo.readyState < 2 ||
            !drawVideoFrame(livenessCanvas, livenessContext, 320)
          ) {
            setFaceStatus("Waiting for a clear camera frame…");
            return;
          }
          const detections = await faceapi
            .detectAllFaces(
              livenessCanvas,
              new faceapi.TinyFaceDetectorOptions({
                inputSize: 224,
                scoreThreshold: 0.4,
              }),
            )
            .withFaceLandmarks();
          if (
            !loginCameraStream ||
            !livenessChallenge ||
            livenessChallenge.stage === "complete"
          ) {
            return;
          }
          const challenge = livenessChallenge;
          const guide = document.getElementById("loginFaceGuide");
          const isTurningStage =
            challenge.stage === "turnFirst" || challenge.stage === "turnOther";
          if (detections.length !== 1) {
            stableFace = { samples: 0, box: null, since: 0 };
            guide.classList.remove("is-aligned");
            if (detections.length === 0 && isTurningStage) {
              challenge.missedFrames += 1;
              if (challenge.missedFrames <= 4) {
                return;
              }
            }
            setFaceStatus(
              detections.length === 0
                ? "Move into the oval and face the camera."
                : "Only one face should be visible. Ask others to step out of frame.",
            );
            return;
          }
          challenge.missedFrames = 0;
          const box = detections[0].detection.box;
          const frameWidth = livenessCanvas.width;
          const frameHeight = livenessCanvas.height;
          const centerX = (box.x + box.width / 2) / frameWidth;
          const centerY = (box.y + box.height / 2) / frameHeight;
          const faceWidth = box.width / frameWidth;
          const faceHeight = box.height / frameHeight;
          const positionMessage =
            faceWidth < 0.12 || faceHeight < 0.22
              ? "Move a little closer to the camera."
              : faceWidth > 0.75 || faceHeight > 0.90
                ? "Move a little farther from the camera."
                : !isTurningStage && centerX < 0.25
                  ? "Move your face slightly to the right."
                  : !isTurningStage && centerX > 0.75
                    ? "Move your face slightly to the left."
                    : !isTurningStage && centerY < 0.20
                      ? "Move your face slightly lower."
                      : !isTurningStage && centerY > 0.78
                        ? "Move your face slightly higher."
                        : "";
          if (positionMessage) {
            stableFace = { samples: 0, box: null, since: 0 };
            guide.classList.remove("is-aligned");
            setFaceStatus(positionMessage);
            return;
          }
          guide.classList.add("is-aligned");
          const currentBox = { centerX, centerY, width: faceWidth, height: faceHeight };
          const pose = getFacePose(detections[0].landmarks);
          if (!pose) {
            return;
          }
          if (challenge.stage === "calibrate") {
            challenge.yawSamples.push(pose.nosePosition);
            if (challenge.yawSamples.length >= 4) {
              challenge.yawBaseline =
                challenge.yawSamples.reduce(
                  (total, sample) => total + sample,
                  0,
                ) / challenge.yawSamples.length;
              challenge.stage = "turnFirst";
              challenge.yawSamples = [];
              stableFace = { samples: 0, box: currentBox, since: Date.now() };
              setFaceStatus("Look left or right.");
            } else {
              setFaceStatus("Face the camera while it calibrates.");
            }
            return;
          }
          if (challenge.stage === "turnFirst") {
            const turn = pose.nosePosition - challenge.yawBaseline;
            if (Math.abs(turn) >= 0.085) {
              challenge.firstTurn = Math.sign(turn);
              challenge.stage = "turnOther";
              setFaceStatus("Now look to the other side.");
            } else {
              setFaceStatus("Look left or right.");
            }
            return;
          }
          if (challenge.stage === "turnOther") {
            const turn = pose.nosePosition - challenge.yawBaseline;
            if (Math.sign(turn) === -challenge.firstTurn && Math.abs(turn) >= 0.085) {
              challenge.stage = "returnCenter";
              setFaceStatus("Good. Face the camera again and hold still.");
              stableFace = { samples: 0, box: currentBox, since: Date.now() };
            } else {
              setFaceStatus("Look to the other side.");
            }
            return;
          }
          if (challenge.stage === "returnCenter") {
            if (Math.abs(pose.nosePosition - challenge.yawBaseline) > 0.075) {
              stableFace = { samples: 0, box: currentBox, since: Date.now() };
              setFaceStatus("Face the camera again and hold still.");
              return;
            }
          }
          const previousBox = stableFace.box;
          const isStable =
            previousBox &&
            Math.abs(centerX - previousBox.centerX) <= 0.04 &&
            Math.abs(centerY - previousBox.centerY) <= 0.04 &&
            Math.abs(faceWidth - previousBox.width) <= 0.07 &&
            Math.abs(faceHeight - previousBox.height) <= 0.07;
          if (isStable) {
            stableFace.samples += 1;
          } else {
            stableFace = {
              samples: 1,
              box: currentBox,
              since: Date.now(),
            };
          }
          stableFace.box = currentBox;
          if (stableFace.samples >= 3 && Date.now() - stableFace.since >= 300) {
            challenge.stage = "complete";
            verifyButton.disabled = false;
            setFaceStatus("Liveness check passed. Matching your face…");
            verifyButton.click();
            return;
          }
          if (challenge.stage === "returnCenter") {
            setFaceStatus("Face centered. Hold still to finish the liveness check.");
          }
        } catch (error) {
          stableFace = { samples: 0, box: null, since: 0 };
          setFaceStatus(
            error && error.message
              ? `Could not check the camera image: ${error.message}`
              : "Could not check the camera image. Keep the camera running and try again.",
            true,
          );
        } finally {
          faceMonitorBusy = false;
          if (
            loginCameraStream &&
            livenessChallenge &&
            livenessChallenge.stage !== "complete"
          ) {
            faceMonitorTimer = setTimeout(monitorLoginFace, 50);
          }
        }
      };

      if (new URLSearchParams(window.location.search).get("registered") === "1") {
        loginAlert.textContent =
          "Your account is ready. Sign in with your new username and password.";
        loginAlert.classList.remove("d-none", "alert-danger");
        loginAlert.classList.add("alert-success");
      }

      loginForm.addEventListener("submit", async function (event) {
          event.preventDefault();
          const username = document
            .getElementById("loginUsername")
            .value.trim()
            .toLowerCase();
          const password = document.getElementById("loginPassword").value;
          loginAlert.classList.remove("alert-success");
          loginAlert.classList.add("alert-danger");
          try {
            const result = await window.DJSALON_AUTH.login(username, password);
            if (!result.faceRequired) {
              window.location.assign("index.php?login=1");
              return;
            }
            pendingAccount = { pendingToken: result.pendingToken };
            loginAlert.classList.add("d-none");
            loginForm.classList.add("d-none");
            customerFaceVerification.classList.remove("d-none");
            faceLoginAlert.classList.add("d-none");
            setFaceStatus("Start your camera to verify your identity.");
            preloadFaceModels();
          } catch (error) {
            loginAlert.textContent =
              error && error.message
                ? error.message
                : "Could not sign in. Please try again.";
            loginAlert.classList.remove("d-none");
          }
        });

      document
        .getElementById("startFaceLoginButton")
        .addEventListener("click", async function () {
          if (!pendingAccount || !hasRegisteredFace(pendingAccount)) {
            setFaceStatus(
              "Registered facial data is unavailable. Sign in again or contact the salon.",
              true,
            );
            return;
          }
          if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
            setFaceStatus(
              "Camera access is unavailable. Open this page on HTTPS or localhost in a supported browser.",
              true,
            );
            return;
          }
          faceLoginAlert.classList.add("d-none");
          this.disabled = true;
          const cameraSession = ++loginCameraSession;
          setFaceStatus("Loading face verification and requesting camera access.");
          preloadFaceModels();
          try {
            const [, stream] = await Promise.all([
              loadLivenessModels(),
              navigator.mediaDevices.getUserMedia({
                audio: false,
                video: {
                  facingMode: "user",
                  width: { ideal: 640 },
                  height: { ideal: 480 },
                },
              }),
            ]);
            if (cameraSession !== loginCameraSession) {
              stream.getTracks().forEach((track) => track.stop());
              return;
            }
            loginCameraStream = stream;
            loginFaceVideo.srcObject = stream;
            await loginFaceVideo.play();
            await waitForVideoFrame(loginFaceVideo, stream);
            if (cameraSession !== loginCameraSession) {
              releaseLoginCamera();
              return;
            }
            loginFaceVideo.style.aspectRatio = `${loginFaceVideo.videoWidth} / ${loginFaceVideo.videoHeight}`;
            loginFaceVideo.classList.remove("d-none");
            document.getElementById("loginFaceGuide").classList.remove("d-none");
            resetLivenessChallenge();
            this.classList.add("d-none");
            setFaceStatus(
              "Center your face while the camera calibrates, then look left and right.",
            );
            monitorLoginFace();
          } catch (error) {
            releaseLoginCamera();
            this.disabled = false;
            setFaceStatus(
              error && error.name === "NotAllowedError"
                ? "Camera permission was denied. Allow camera access and try again."
                : error && error.name === "NotFoundError"
                  ? "No camera was found. Connect a camera and try again."
                  : error && error.message
                    ? `Could not start face verification: ${error.message}`
                    : "Could not start the camera. Check that it is connected and not in use by another app.",
              true,
            );
          }
        });

      document
        .getElementById("verifyFaceLoginButton")
        .addEventListener("click", async function () {
          if (
            !pendingAccount ||
            !hasRegisteredFace(pendingAccount) ||
            !loginCameraStream
          ) {
            setFaceStatus(
              "Start the camera and confirm that registered facial data is available.",
              true,
            );
            return;
          }
          if (!livenessChallenge || livenessChallenge.stage !== "complete") {
            setFaceStatus(
              "Complete the left-and-right head-turn prompts before face matching.",
              true,
            );
            return;
          }
          faceLoginAlert.classList.add("d-none");
          this.disabled = true;
          setFaceStatus("Checking for one live face and comparing it with your registered face.");
          const captureCanvas = document.createElement("canvas");
          const captureContext = captureCanvas.getContext("2d");
          try {
            await loadRecognitionModels();
            if (!drawVideoFrame(captureCanvas, captureContext, 0)) {
              throw new Error(
                "Wait for an active camera frame before verifying.",
              );
            }
            let detections = await faceapi
              .detectAllFaces(
                captureCanvas,
                new faceapi.SsdMobilenetv1Options({ minConfidence: 0.35 }),
              )
              .withFaceLandmarks()
              .withFaceDescriptors();
            if (detections.length === 0) {
              detections = await faceapi
                .detectAllFaces(
                  captureCanvas,
                  new faceapi.TinyFaceDetectorOptions({
                    inputSize: 320,
                    scoreThreshold: 0.35,
                  }),
                )
                .withFaceLandmarks()
                .withFaceDescriptors();
            }
            if (detections.length !== 1) {
              throw new Error(
                detections.length === 0
                  ? "No face was detected. Use a clear, front-facing image."
                  : "More than one face was detected. Only one person should be in frame.",
              );
            }
            // The server compares the live face with the encrypted one it stores.
            await window.DJSALON_AUTH.verifyFace(
              pendingAccount.pendingToken,
              Array.from(detections[0].descriptor),
            );
            releaseLoginCamera();
            window.location.assign("index.php?login=1");
          } catch (error) {
            const message =
              error && error.message
                ? error.message
                : "Face verification could not be completed. Check your connection and try again.";
            faceLoginAlert.textContent = message;
            faceLoginAlert.classList.remove("d-none");
            const fatalError =
              error &&
              (error.status === 403 ||
                error.status === 429 ||
                (error.status === 401 && /expired/i.test(message)));
            if (fatalError || !loginCameraStream) {
              setFaceStatus("Face verification did not pass.", true);
              releaseLoginCamera();
            } else {
              this.disabled = false;
              setFaceStatus(
                "Adjust lighting or center your face, then click Verify face now.",
                true,
              );
            }
          } finally {
            captureCanvas.width = 0;
            captureCanvas.height = 0;
          }
        });

      document
        .getElementById("backToLoginButton")
        .addEventListener("click", function () {
          releaseLoginCamera();
          pendingAccount = null;
          customerFaceVerification.classList.add("d-none");
          loginForm.classList.remove("d-none");
          faceLoginAlert.classList.add("d-none");
          setFaceStatus("");
        });
      window.addEventListener("pagehide", releaseLoginCamera);
    </script>
  </body>
</html>