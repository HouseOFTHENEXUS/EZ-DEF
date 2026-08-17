/**
 * Browser-only MediaPipe adapter. This file owns camera/media APIs and model
 * loading; all framing and response decisions remain in pure vision-core.js.
 */

const WASM_ROOT = new URL("./vendor/mediapipe/wasm", import.meta.url).href;
const MODEL_URL = new URL(
  "./vendor/mediapipe/pose_landmarker_lite.task",
  import.meta.url,
).href;

export const CAMERA_FACING_MODES = Object.freeze(["user", "environment"]);

function assertFacingMode(value) {
  if (!CAMERA_FACING_MODES.includes(value)) {
    throw new RangeError(`Unknown camera facing mode: ${value}`);
  }
}

export async function listCameraInputs() {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const devices = await navigator.mediaDevices.enumerateDevices();
  return devices
    .filter((device) => device.kind === "videoinput")
    .map((device, index) => Object.freeze({
      id: device.deviceId,
      label: device.label || `Camera ${index + 1}`,
    }));
}

export async function createPoseAdapter({
  wasmRoot = WASM_ROOT,
  modelUrl = MODEL_URL,
  minPoseDetectionConfidence = 0.62,
  minPosePresenceConfidence = 0.62,
  minTrackingConfidence = 0.62,
} = {}) {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera access is not supported in this browser.");
  }

  const { FilesetResolver, PoseLandmarker } = await import(
    "./vendor/mediapipe/vision_bundle.mjs"
  );
  const fileset = await FilesetResolver.forVisionTasks(wasmRoot);
  const landmarker = await PoseLandmarker.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: modelUrl },
    runningMode: "VIDEO",
    numPoses: 1,
    minPoseDetectionConfidence,
    minPosePresenceConfidence,
    minTrackingConfidence,
    outputSegmentationMasks: false,
  });

  let stream = null;
  let facingMode = "user";
  let lastVideoTime = -1;
  const lightCanvas = document.createElement("canvas");
  lightCanvas.width = 32;
  lightCanvas.height = 24;
  const lightContext = lightCanvas.getContext("2d", {
    alpha: false,
    willReadFrequently: true,
  });

  function measureBrightness(video) {
    if (!lightContext || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return null;
    }
    lightContext.drawImage(video, 0, 0, lightCanvas.width, lightCanvas.height);
    const pixels = lightContext.getImageData(0, 0, lightCanvas.width, lightCanvas.height).data;
    let luminance = 0;
    for (let index = 0; index < pixels.length; index += 4) {
      luminance += 0.2126 * pixels[index]
        + 0.7152 * pixels[index + 1]
        + 0.0722 * pixels[index + 2];
    }
    return luminance / (pixels.length / 4) / 255;
  }

  async function start(video, { facing = "user", deviceId = null } = {}) {
    if (!(video instanceof HTMLVideoElement)) {
      throw new TypeError("start() requires an HTMLVideoElement.");
    }
    assertFacingMode(facing);
    await stop();
    const videoConstraints = {
      width: { ideal: 1280 },
      height: { ideal: 720 },
      frameRate: { ideal: 30, max: 30 },
      ...(deviceId
        ? { deviceId: { exact: deviceId } }
        : { facingMode: { ideal: facing } }),
    };
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: videoConstraints,
    });
    facingMode = facing;
    video.srcObject = stream;
    video.muted = true;
    video.playsInline = true;
    await video.play();
    lastVideoTime = -1;
    return Object.freeze({
      facingMode,
      settings: Object.freeze({ ...(stream.getVideoTracks()[0]?.getSettings?.() || {}) }),
    });
  }

  function detect(video, timestampMs = performance.now()) {
    if (!stream || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      return Object.freeze({
        timestampMs,
        landmarks: null,
        worldLandmarks: null,
        brightness: null,
        facingMode,
      });
    }
    if (video.currentTime === lastVideoTime) return null;
    lastVideoTime = video.currentTime;
    const result = landmarker.detectForVideo(video, timestampMs);
    return Object.freeze({
      timestampMs,
      landmarks: result.landmarks?.[0] || null,
      worldLandmarks: result.worldLandmarks?.[0] || null,
      brightness: measureBrightness(video),
      facingMode,
    });
  }

  async function stop() {
    if (!stream) return;
    stream.getTracks().forEach((track) => track.stop());
    stream = null;
    lastVideoTime = -1;
  }

  async function close() {
    await stop();
    landmarker.close();
  }

  return Object.freeze({
    start,
    detect,
    stop,
    close,
    getFacingMode: () => facingMode,
    isStreaming: () => Boolean(stream),
  });
}
