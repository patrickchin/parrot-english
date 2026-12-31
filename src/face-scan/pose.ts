export const poses = [
  { id: 'front', label: 'Front', title: 'Look straight ahead', hint: 'Look into the lens with a relaxed expression.' },
  { id: 'left', label: 'Left', title: 'Turn to your left', hint: 'Keep your chin level as you turn.' },
  { id: 'right', label: 'Right', title: 'Turn to your right', hint: 'Keep your chin level as you turn.' },
  { id: 'up', label: 'Up', title: 'Lift your chin', hint: 'Tilt slightly. Keep facing forward.' },
  { id: 'down', label: 'Down', title: 'Lower your chin', hint: 'Tilt slightly. Keep facing forward.' },
] as const;

export type Pose = typeof poses[number];
export type PoseId = Pose['id'];
export type Face = {
  pitch: number;
  yaw: number;
  roll: number;
  x: number;
  y: number;
  width: number;
  height: number;
  light: number;
  eyes?: { x: number; y: number; span: number };
};
export type Reading = { count: number; face?: Face };

export const sampleInterval = 65;
const holdDuration = 640;
const initialCue = 'Center your face in the oval';
export function approachCue(pose: PoseId) {
  if (pose === 'front') return initialCue;
  if (pose === 'left' || pose === 'right') return 'Turn slowly';
  return 'Tilt slowly';
}

function guidance(reading: Reading, pose: PoseId, ratio: number, calibration: number, holding: boolean): string {
  if (reading.count > 1) return 'Keep just your face in view';
  const face = reading.face;
  if (!face) return initialCue;

  // Translate the uncropped frame into the coordinates of the cover-fit preview.
  const horizontalCrop = Math.max(1, ratio);
  const verticalCrop = Math.max(1, 1 / ratio);
  const x = (face.x - 0.5) * horizontalCrop;
  const y = (face.y - 0.5) * verticalCrop;
  const width = face.width * horizontalCrop;
  const height = face.height * verticalCrop;
  if (Math.abs(x) > 0.20 || Math.abs(y) > 0.21) return 'Move back to the center of the oval';
  if (height > 0.77 || width > 0.81) return 'Move a little farther away';
  // Chin movement shortens the projected face in the tighter portrait viewfinder.
  const minimumHeight = pose === 'up' || pose === 'down' ? 0.31 : 0.34;
  if (height < minimumHeight) return 'Move a little closer';
  if (face.light < 34) return 'Face a window or a soft light';

  const tolerance = holding ? 3 : 0;
  const pitch = face.pitch - (pose === 'front' ? 0 : calibration);
  const yaw = pose === 'right' ? -face.yaw : face.yaw;
  if (Math.abs(face.roll) > 17 + tolerance) return 'Straighten your head';
  if (pose === 'left' || pose === 'right') {
    if (Math.abs(pitch) > 21 + tolerance) return 'Keep your chin level';
    if (yaw < 23 - tolerance) return yaw < -14 ? 'Turn the other way' : 'Turn a little farther';
    if (yaw > 44 + tolerance) return 'Turn back a touch';
  } else {
    if (Math.abs(yaw) > 12 + tolerance) return 'Face the camera directly';
    if (pose === 'front' && Math.abs(pitch) > 19 + tolerance) return 'Keep your chin level';
    if (pose === 'up' || pose === 'down') {
      const tilt = pose === 'up' ? -pitch : pitch;
      if (tilt < 13 - tolerance) return tilt < -8 ? 'Tilt the other way' : 'Tilt your chin a little more';
      if (tilt > 30 + tolerance) return 'Bring your chin back a touch';
    }
  }
  return 'Hold still';
}

export function createHold(pose: PoseId) {
  let lastTime: number | undefined;
  let held = 0;
  let previous: Face | undefined;
  let wasGood = false;
  let visibleCue = approachCue(pose);
  let pendingCue = visibleCue;
  let cueSince = 0;
  let startedAt: number | undefined;
  return {
    update(reading: Reading, ratio: number, calibration: number, now: number) {
      startedAt ??= now;
      const elapsed = lastTime === undefined ? 0 : now - lastTime;
      lastTime = now;
      const face = reading.face;
      const prior = previous;
      previous = face;
      const cue = guidance(reading, pose, ratio, calibration, wasGood);
      const steady = !face || !prior || (
        Math.abs(face.yaw - prior.yaw) < 5 &&
        Math.abs(face.pitch - prior.pitch) < 5 &&
        Math.hypot(face.x - prior.x, face.y - prior.y) < 0.035
      );
      const good = cue === 'Hold still' && steady;
      if (good) {
        if (elapsed > 320) held = 0;
        else if (wasGood) held = Math.min(holdDuration, held + elapsed);
      } else {
        held = reading.count === 1 ? Math.max(0, held - elapsed * 2.5) : 0;
      }
      if (cue !== pendingCue) {
        pendingCue = cue;
        cueSince = now;
      }
      // Let the new direction settle before correcting the previous pose.
      if (good || reading.count > 1 || (now - startedAt > 320 && now - cueSince > 120)) visibleCue = cue;
      wasGood = good;
      return { cue: visibleCue, progress: held / holdDuration, capture: good && held >= holdDuration };
    },
  };
}

export function frontFramingCue(reading: Reading, ratio: number) {
  return guidance(reading, 'front', ratio, 0, true);
}
