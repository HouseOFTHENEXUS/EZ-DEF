# Vendored MediaPipe vision runtime

EZ-DIT vendors `@mediapipe/tasks-vision` version `0.10.35` and the official
Pose Landmarker Lite float16 model so camera inference can run on-device with
relative, same-origin URLs and without a CDN request.

- Package: <https://www.npmjs.com/package/@mediapipe/tasks-vision/v/0.10.35>
- Upstream source: <https://github.com/google-ai-edge/mediapipe>
- Model source: <https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task>
- Package integrity: `sha512-HOvadwVRE6JC+45nyYhmnywnr5h/J8KZvOeUNVOG9q/0875pZgItznFB9bRTvLc264YSJqiZ1NsIpCStJw/egg==`
- Model SHA-256: `59929E1D1EE95287735DDD833B19CF4AC46D29BC7AFDDBBF6753C459690D574A`

MediaPipe is distributed under the Apache License 2.0. See
`LICENSE-APACHE-2.0.txt` in this directory. The model is used as provided by
the official MediaPipe model bucket. EZ-DIT does not upload frames or send
inference data to Google; these files are served by the same static host as
the app and execute locally in the browser.
