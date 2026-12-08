import { Euler, Quaternion, Vector3 } from 'three';

const horizontalAxis = new Vector3(0, 1, 0);
const verticalAxis = new Vector3(1, 0, 0);
const horizontal = new Quaternion();
const vertical = new Quaternion();

export function viewerOrientation(tilt, heading) {
  return new Quaternion().setFromEuler(new Euler(tilt, heading, 0, 'YXZ'));
}

// Screen-space axes stay consistent through a full turn. Accumulating Euler
// pitch/yaw instead would introduce a pole and the former +/-65 degree stop.
export function rotateViewer(orientation, yaw, pitch) {
  horizontal.setFromAxisAngle(horizontalAxis, yaw);
  vertical.setFromAxisAngle(verticalAxis, pitch);
  return orientation.premultiply(vertical).premultiply(horizontal).normalize();
}
