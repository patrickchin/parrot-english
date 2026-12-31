import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision';
import simdLoader from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import scalarLoader from '@mediapipe/tasks-vision/vision_wasm_nosimd_internal.js?url';
import type { Reading } from './pose';

type Frame = HTMLCanvasElement | OffscreenCanvas | ImageBitmap;

export async function createLandmarker() {
  const base = new URL('/face-scan/runtime/0.10.35/', location.origin);
  const simd = await FilesetResolver.isSimdSupported();
  const modelAssetPath = new URL('face_landmarker.task', base).href;
  const landmarker = await FaceLandmarker.createFromOptions({
    wasmLoaderPath: new URL(simd ? simdLoader : scalarLoader, location.origin).href,
    wasmBinaryPath: new URL(simd ? 'vision_wasm_internal.wasm' : 'vision_wasm_nosimd_internal.wasm', base).href,
  }, {
    baseOptions: { modelAssetPath, delegate: 'CPU' },
    runningMode: 'VIDEO',
    numFaces: 2,
    minFaceDetectionConfidence: 0.55,
    minFacePresenceConfidence: 0.6,
    outputFacialTransformationMatrixes: true,
  });

  const meter = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(12, 12) : document.createElement('canvas');
  meter.width = meter.height = 12;
  const context = meter.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  return {
    close: () => landmarker.close(),
    read(frame: Frame, time: number): Reading {
      const result = landmarker.detectForVideo(frame, time);
      const count = result.faceLandmarks.length;
      const matrix = result.facialTransformationMatrixes[0]?.data;
      if (count !== 1 || matrix?.length !== 16) return { count };
      const points = result.faceLandmarks[0];
      let minX = 1, maxX = 0, minY = 1, maxY = 0;
      for (const { x, y } of points) {
        minX = Math.min(x, minX);
        maxX = Math.max(x, maxX);
        minY = Math.min(y, minY);
        maxY = Math.max(y, maxY);
      }
      const x = (minX + maxX) / 2, y = (minY + maxY) / 2;
      const width = maxX - minX, height = maxY - minY;
      let light = 255;
      if (context && width > 0 && height > 0) {
        // Sample the central region of the face so a bright background cannot pass the light check.
        context.clearRect(0, 0, 12, 12);
        context.drawImage(frame, (x - width * .18) * frame.width, (y - height * .2) * frame.height,
          width * .36 * frame.width, height * .4 * frame.height, 0, 0, 12, 12);
        const pixels = context.getImageData(0, 0, 12, 12).data;
        light = 0;
        for (let i = 0; i < pixels.length; i += 4) light += .2126 * pixels[i] + .7152 * pixels[i + 1] + .0722 * pixels[i + 2];
        light /= 144;
      }
      const degrees = 180 / Math.PI;
      const [leftEye, rightEye] = [points[33], points[263]];
      return { count, face: {
        x, y, width, height, light,
        eyes: {
          x: (leftEye.x + rightEye.x) / 2,
          y: (leftEye.y + rightEye.y) / 2,
          span: Math.abs(leftEye.x - rightEye.x),
        },
        // Use the person's perspective: positive yaw is their left and positive pitch is chin down.
        yaw: Math.atan2(matrix[8], Math.hypot(matrix[0], matrix[4])) * degrees,
        pitch: Math.atan2(-matrix[9], matrix[10]) * degrees,
        roll: Math.atan2(matrix[4], matrix[0]) * degrees,
      } };
    },
  };
}
