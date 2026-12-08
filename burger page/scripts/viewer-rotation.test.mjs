import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { rotateViewer, viewerOrientation } from '../src/components/viewer-rotation.mjs';

test('vertical rotation passes the old limit and completes a full revolution', () => {
  const orientation = viewerOrientation(0, 0);
  rotateViewer(orientation, 0, Math.PI);
  assert.ok(new Vector3(0, 1, 0).applyQuaternion(orientation).y < -0.999);
  rotateViewer(orientation, 0, Math.PI);
  assert.ok(orientation.angleTo(viewerOrientation(0, 0)) < 1e-7);
});

test('horizontal dragging keeps using the screen vertical axis after inversion', () => {
  const orientation = viewerOrientation(0, 0);
  rotateViewer(orientation, 0, Math.PI);
  rotateViewer(orientation, Math.PI / 2, 0);
  const front = new Vector3(0, 0, 1).applyQuaternion(orientation);
  assert.ok(front.x < -0.999 && Math.abs(front.y) < 1e-7 && Math.abs(front.z) < 1e-7);
});

test('many mixed turns remain finite and normalized without an Euler pole', () => {
  const orientation = viewerOrientation(0.14, -0.35);
  for (let i = 0; i < 10000; i++) rotateViewer(orientation, Math.sin(i) * 0.09, Math.cos(i * 0.7) * 0.12);
  assert.ok(orientation.toArray().every(Number.isFinite));
  assert.ok(Math.abs(orientation.length() - 1) < 1e-12);
});
