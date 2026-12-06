export type RobotMotionBodyPart = "left_arm" | "right_arm" | "waist";
export type RobotArmMotionBodyPart = Exclude<RobotMotionBodyPart, "waist">;

export interface RobotJointLimit {
  min: number;
  max: number;
}

export interface RobotJointValue {
  name: string;
  position: number;
  velocity?: number | null;
  limit: RobotJointLimit | null;
  errorCode: number | string | null;
}

export interface RobotJointGroupSnapshot {
  bodyPart: RobotMotionBodyPart;
  jointNames: string[];
  positions: number[];
  velocities?: Array<number | null>;
  joints: RobotJointValue[];
}

export interface RobotGdkRecoveryRequirement {
  required: true;
  state: "STOP_UNCONFIRMED" | string;
  robot_stop_confirmed: false;
  reason: string;
  operation: string;
  marked_at: string;
  source_result?: Record<string, unknown>;
}

export interface RobotGdkRecoveryPayload {
  confirmed: boolean;
  code?: string;
  state?: "STOP_UNCONFIRMED" | "CONFIRMED" | string;
  required?: boolean;
  robot_stop_confirmed?: boolean;
  requirement?: RobotGdkRecoveryRequirement;
  stability?: Record<string, unknown>;
  clear_result?: Record<string, unknown>;
}

export interface RobotGdkRecoveryState {
  available: true;
  backend: "agibot_gdk.Robot";
  action: "get_gdk_recovery_state";
  checkedAt: string;
  source: "get_current_pose";
  required: boolean;
  confirmed: boolean;
  state: "STOP_UNCONFIRMED" | "CONFIRMED" | string;
  robot_stop_confirmed: boolean;
  gdk_recovery?: RobotGdkRecoveryPayload;
}

export interface RobotFramePoseSnapshot {
  bodyPart: RobotArmMotionBodyPart;
  frameName: string;
  position: [number, number, number] | number[];
  orientation: [number, number, number, number] | number[];
  values: [number, number, number, number, number, number, number] | number[];
}

export interface RobotCurrentPoseSnapshot {
  available: true;
  backend: "agibot_gdk.Robot";
  collectedAt: string;
  jointCount: number;
  groups: Record<RobotMotionBodyPart, RobotJointGroupSnapshot>;
  framePoses: Partial<Record<RobotArmMotionBodyPart, RobotFramePoseSnapshot>>;
  nonzeroErrorJoints: Pick<RobotJointValue, "name" | "errorCode">[];
  motionStatus: {
    mode?: number | string | null;
    controlMode?: number | string | null;
    errorCode: number | string | null;
    errorMsg: string;
  };
  wholeBodyStatus: Record<string, unknown>;
  gdk_recovery?: RobotGdkRecoveryPayload;
}

export interface RobotGdkRecoveryConfirmInput {
  sampleCount?: number;
  sampleIntervalMs?: number;
  maxJointVelocity?: number;
  maxPositionDelta?: number;
}

export interface RobotGdkRecoveryConfirmationSnapshot {
  available: true;
  backend: "agibot_gdk.Robot";
  action: "confirm_gdk_recovery";
  confirmed: true;
  sampleCount: number;
  sampleIntervalSeconds: number;
  policy: Record<string, unknown>;
  collectedAt: string;
  samples: Array<Record<string, unknown>>;
  gdk_recovery?: RobotGdkRecoveryPayload;
}

export interface RobotIdentityInput {
  timeoutMs?: number;
}

export interface RobotIdentitySnapshot {
  available: true;
  backend: "agibot_gdk";
  action: "get_robot_identity";
  robotAid: string;
  robotSerial: string;
  suggestedRobotSerial: string;
  identitySource: string;
  timeoutMs?: number;
  collectedAt: string;
  raw?: Record<string, unknown>;
}

export type RobotCameraId =
  | "hand_left_color"
  | "hand_right_color"
  | "head_color";

export interface RobotCameraFrameInput {
  cameraId?: RobotCameraId | string;
  timeoutMs?: number;
}

export interface RobotCameraFrameSnapshot {
  available: true;
  backend: "agibot_gdk.Robot";
  action: "get_camera_frame";
  cameraId: string;
  gdkCameraType: string;
  mimeType: string;
  imageBase64: string;
  dataUrl: string;
  width: number;
  height: number;
  encoding: string;
  timestampNs: number | string | null;
  collectedAt: string;
  raw?: Record<string, unknown>;
}

export interface RobotCameraCalibrationInput {
  cameraIds?: Array<RobotCameraId | string>;
  includeExtrinsics?: boolean;
  timeoutMs?: number;
}

export interface RobotCameraIntrinsicCalibration {
  cameraId: string;
  gdkCameraType: string;
  fx: number;
  fy: number;
  cx: number;
  cy: number;
  intrinsic: number[];
  distortion: number[];
  distortionOrder: string[];
  distortionCoefficients: Record<string, number>;
  collectedAt: string;
  raw?: Record<string, unknown>;
}

export interface RobotCameraExtrinsicProbe {
  cameraId: string;
  gdkSensorExtrinsicType: string;
  description: string;
  translation: { x: number | null; y: number | null; z: number | null };
  rotation: { x: number | null; y: number | null; z: number | null; w: number | null };
  directionVerified: boolean;
  collectedAt: string;
}

export interface RobotCameraCalibrationWarning {
  cameraId?: string;
  stage: string;
  message: string;
  errorType?: string;
  sensorExtrinsicType?: string;
}

export interface RobotCameraCalibrationSnapshot {
  available: true;
  backend: "agibot_gdk.Robot";
  action: "get_camera_calibration";
  cameraIds: string[];
  timeoutMs?: number;
  calibrations: RobotCameraIntrinsicCalibration[];
  extrinsics?: RobotCameraExtrinsicProbe[];
  warnings?: RobotCameraCalibrationWarning[];
  collectedAt: string;
  raw?: Record<string, unknown>;
}

export interface RobotHighPrecisionMapInput {
  mapId?: number | null;
  timeoutMs?: number;
  includePreview?: boolean;
  previewMaxSide?: number;
  previewTimeoutMs?: number;
}

export interface RobotHighPrecisionMapRecord {
  id: number | null;
  name: string;
  isCurrMap: boolean;
  raw?: Record<string, unknown> | unknown;
}

export interface RobotHighPrecisionMapSequencePreview {
  type?: string | null;
  count: number;
  sample: unknown[];
}

export interface RobotHighPrecisionGridPreview {
  encoding: "occupancy_int8_downsample_nearest";
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  scale: number;
  dataLength: number;
  data?: number[];
  dataSample?: number[];
  dataOmitted?: number;
  maxSide?: number;
  buildMs?: number;
}

export interface RobotHighPrecisionGridMapSummary {
  width: number | null;
  height: number | null;
  resolution: number | null;
  origin?: Record<string, unknown> | null;
  expectedDataLength?: number | null;
  dataType?: string | null;
  dataLength: number;
  dataSample: unknown[];
  preview?: RobotHighPrecisionGridPreview | null;
  previewError?: Record<string, unknown> | null;
  rawKeys?: string[];
}

export interface RobotHighPrecisionMapDetail {
  id: number | null;
  name: string;
  gravity?: Record<string, unknown> | null;
  gridMap?: RobotHighPrecisionGridMapSummary | null;
  walls?: RobotHighPrecisionMapSequencePreview;
  infeasibleAreas?: RobotHighPrecisionMapSequencePreview;
  guidePoints?: RobotHighPrecisionMapSequencePreview;
  pointCloud?: RobotHighPrecisionMapSequencePreview;
  rawKeys?: string[];
}

export interface RobotHighPrecisionMapSnapshot {
  available: true;
  backend: "agibot_gdk.Map";
  action: "get_high_precision_maps";
  timeoutMs?: number;
  includePreview?: boolean;
  previewMaxSide?: number;
  previewTimeoutMs?: number;
  requestedMapId?: number | null;
  selectedMapId?: number | null;
  mapCount: number;
  maps: RobotHighPrecisionMapRecord[];
  mapDetail?: RobotHighPrecisionMapDetail | null;
  timings?: Record<string, number>;
  collectedAt: string;
  raw?: Record<string, unknown>;
}

export interface RobotCameraCaptureFrame {
  type: "camera_capture_frame" | "qr_capture_frame";
  sessionId: string;
  frameIndex: number;
  executorAid?: string;
  captureRateFps: number;
  cameraId: string;
  mimeType: string;
  imageBase64: string;
  dataUrl: string;
  width: number;
  height: number;
  encoding: string;
  imageSha256?: string;
  timestampNs: number | string | null;
  capturedAt: string;
  duplicateTimestampCount?: number;
  reopenedCameraCount?: number;
  raw?: Record<string, unknown>;
}

export interface QrMappingCapturedFrame {
  id: string;
  sessionId?: string;
  frameIndex?: number;
  robotSerial: string;
  projectName: string;
  cameraId: string;
  markerType?: string;
  markerSizeMeters?: number;
  captureRateFps?: number;
  fileName: string;
  filePath: string;
  mimeType: string;
  width: number;
  height: number;
  timestampNs?: number | string | null;
  capturedAt: string;
  thumbnailDataUrl?: string;
}

export type QrMappingProjectStatus =
  | "not_found"
  | "empty"
  | "captured"
  | "mapped"
  | "recording_dirty"
  | "recorded"
  | "busy";

export interface QrMappingProjectPathInput {
  robotSerial: string;
  projectName: string;
}

export interface QrMappingProjectPaths {
  available: true;
  backend: "executor.filesystem";
  action: "get_qr_project_path";
  robotSerial: string;
  projectName: string;
  exists: boolean;
  projectStatus: QrMappingProjectStatus | string;
  dataRoot: string;
  robotRoot: string;
  sensorRoot: string;
  projectRoot: string;
  imagesDir: string;
  mapsDir: string;
  pointDir: string;
  waypointsDir: string;
  capturesFile: string;
  manifestPath: string;
  collectedAt: string;
}

export interface QrMappingProjectSnapshotInput extends QrMappingProjectPathInput {
  imageLimit?: number;
}

export interface QrMappingProjectListInput {
  robotSerial: string;
}

export interface QrMappingProjectRecord {
  projectName: string;
  projectRoot: string;
  projectStatus: QrMappingProjectStatus | string;
  mapCount: number;
  targetPointCount: number;
  initialPhotoPointCount: number;
  activeMapName?: string | null;
  updatedAt?: string;
}

export interface QrMappingProjectList {
  available: true;
  backend: "executor.filesystem";
  action: "list_qr_projects";
  robotSerial: string;
  dataRoot: string;
  robotRoot: string;
  projectParent: string;
  projects: QrMappingProjectRecord[];
  projectCount: number;
  collectedAt: string;
}

export interface QrMappingRemoteImageRecord {
  fileName: string;
  remotePath: string;
  timestampMs?: number | null;
  sizeBytes?: number;
  updatedAt?: string;
  thumbnailDataUrl?: string;
}

export interface QrMappingProjectMapRecord extends QrMappingMapRecord {
  active?: boolean;
}

export interface QrMappingProjectWarning {
  stage: string;
  message: string;
}

export interface QrMappingProjectSnapshot extends Omit<QrMappingProjectPaths, "action"> {
  action: "get_qr_project_snapshot";
  imageCount: number;
  images: QrMappingRemoteImageRecord[];
  maps: QrMappingProjectMapRecord[];
  targetPoints?: PointRecordingPointRecord[];
  initialPhotoPoints?: PointRecordingPointRecord[];
  activeMapName?: string | null;
  manifest?: Record<string, unknown>;
  warnings?: QrMappingProjectWarning[];
}

export interface QrMappingBuildMapInput {
  rootDir: string;
  robotSerial: string;
  projectName: string;
  mapName: string;
  calibrationFilePath: string;
  cameraId?: RobotCameraId | string;
  markerType: string;
  markerSizeMeters: number;
}

export interface QrMappingMapQuality {
  originMarkerId?: number;
  markerIds?: number[];
  nMarkers?: number;
  nImages?: number;
  nFramesUsed?: number;
  nObservations?: number;
  reprojRmsPxInitial?: number;
  reprojRmsPxFinal?: number;
  message?: string;
}

export interface QrMappingMapRecord {
  mapName: string;
  projectName: string;
  robotSerial: string;
  mapYmlPath: string;
  camYmlPath?: string;
  pcdPath?: string;
  logPath?: string;
  statsPath?: string;
  status: "success";
  updatedAt: string;
  quality?: QrMappingMapQuality;
}

export interface QrMappingDeleteMapInput {
  rootDir: string;
  robotSerial: string;
  projectName: string;
  mapName: string;
}

export interface QrMappingDeleteMapResult {
  mapName: string;
  deletedPaths: string[];
}

export interface QrMappingPcdPoint {
  x: number;
  y: number;
  z: number;
}

export interface QrMappingPcdPreviewInput {
  rootDir: string;
  robotSerial: string;
  projectName: string;
  mapName: string;
  maxPoints?: number;
}

export interface QrMappingPcdPreview {
  mapName: string;
  filePath: string;
  format: "ascii" | "binary" | "binary_compressed";
  fields: string[];
  pointCount: number;
  points: QrMappingPcdPoint[];
  truncated: boolean;
}

export interface QrMappingStartCameraCaptureInput {
  rootDir: string;
  robotSerial: string;
  projectName: string;
  cameraId: RobotCameraId | string;
  markerType: string;
  markerSizeMeters: number;
  captureRateFps: number;
  timeoutMs?: number;
}

export interface QrMappingStartCameraCaptureResult {
  sessionId: string;
  frameTopic: string;
  cameraId: string;
  captureRateFps: number;
  timeoutMs: number;
  startedAt: string;
  calibrationSaved?: boolean;
  calibrationFilePath?: string;
  extrinsicFilePath?: string;
  calibrationWarnings?: string[];
}

export interface QrMappingStopCameraCaptureInput {
  sessionId: string;
}

export interface QrMappingStopCameraCaptureResult {
  sessionId: string;
  cameraId?: string;
  captureRateFps?: number;
  framesCaptured?: number;
  framesPublished?: number;
  framesSaved?: number;
  startedAt?: string;
  stoppedAt?: string;
  stopReason?: string;
  stopForced?: boolean;
}

export interface QrMappingCameraCaptureFrameEvent {
  sessionId: string;
  frame: RobotCameraCaptureFrame;
  capturedFrame?: QrMappingCapturedFrame;
  savedCount: number;
  error?: string;
}

export type PointRecordingArm = "left_arm" | "right_arm";

export type PointRecordingPointKind = "target" | "initial_photo";

export interface PointRecordingLocalizeQuality {
  ok?: boolean;
  nMarkers?: number;
  usedIds?: number[];
  reprojPx?: number;
  dictName?: string;
  message?: string;
}

export interface PointRecordingPointRecord {
  pointKind: PointRecordingPointKind;
  pointName: string;
  arm?: PointRecordingArm | string;
  cameraId?: RobotCameraId | string;
  mapName?: string;
  savedAt?: string;
  pointFilePath?: string;
  waypointDir?: string;
  tfBaselinkTagPath?: string | null;
  tfTagEePath?: string | null;
  jointsPath?: string | null;
  statsPath?: string | null;
  absJointsCount?: number;
  quality?: PointRecordingLocalizeQuality | null;
  targetPointCount?: number;
  targetPointNames?: string[];
  minMarkers?: number;
  submitted?: boolean;
  localizationReady?: boolean;
  scanReady?: boolean;
  scan?: Record<string, unknown>;
  sdk?: Record<string, unknown>;
}

export interface PointRecordingSavePointBaseInput {
  robotSerial: string;
  projectName: string;
  pointName: string;
  arm: PointRecordingArm;
  cameraId: RobotCameraId | string;
  mapName?: string;
  timeoutMs?: number;
}

export type PointRecordingSaveTargetPointInput = PointRecordingSavePointBaseInput;

export interface PointRecordingSaveInitialPhotoPointInput
  extends PointRecordingSavePointBaseInput {
  minMarkers?: number;
}

export interface PointRecordingDeletePointInput {
  robotSerial: string;
  projectName: string;
  pointName: string;
}

export interface PointRecordingSubmitInput {
  robotSerial: string;
  projectName: string;
}

export interface PointRecordingSaveTargetPointResult extends PointRecordingPointRecord {
  available: true;
  backend: string;
  action: "save_qr_target_point";
  robotSerial: string;
  projectName: string;
  pointKind: "target";
  dataRoot?: string;
  projectRoot?: string;
  pointDir?: string;
  waypointsDir?: string;
  gdk?: Record<string, unknown>;
  collectedAt?: string;
}

export interface PointRecordingSaveInitialPhotoPointResult
  extends PointRecordingPointRecord {
  available: true;
  backend: string;
  action: "save_qr_initial_photo_point";
  robotSerial: string;
  projectName: string;
  pointKind: "initial_photo";
  dataRoot?: string;
  projectRoot?: string;
  pointDir?: string;
  waypointsDir?: string;
  gdk?: Record<string, unknown>;
  collectedAt?: string;
}

export interface PointRecordingDeletePointResult extends PointRecordingPointRecord {
  available: true;
  backend: string;
  action: "delete_qr_target_point" | "delete_qr_initial_photo_point";
  robotSerial: string;
  projectName: string;
  deletedPaths: string[];
  updatedPaths?: string[];
  affectedInitialPhotoPoints?: string[];
  targetPointCount: number;
  initialPhotoPointCount: number;
  dataRoot?: string;
  projectRoot?: string;
  pointDir?: string;
  waypointsDir?: string;
  collectedAt?: string;
}

export interface PointRecordingSubmitResult {
  available: true;
  backend: string;
  action: "submit_point_recording";
  robotSerial: string;
  projectName: string;
  targetPointCount: number;
  initialPhotoPointCount: number;
  builtInitialPhotoPoints?: PointRecordingPointRecord[];
  submittedAt: string;
  projectRoot?: string;
  pointDir?: string;
  waypointsDir?: string;
  collectedAt?: string;
}

export interface PointRecordingStartCameraPreviewInput {
  cameraId: RobotCameraId | string;
  captureRateFps?: number;
  timeoutMs?: number;
}

export interface PointRecordingStartCameraPreviewResult {
  sessionId: string;
  frameTopic: string;
  cameraId: string;
  captureRateFps: number;
  timeoutMs: number;
  startedAt: string;
}

export interface PointRecordingStopCameraPreviewInput {
  sessionId: string;
}

export interface PointRecordingStopCameraPreviewResult {
  sessionId: string;
  cameraId?: string;
  captureRateFps?: number;
  framesCaptured?: number;
  framesPublished?: number;
  startedAt?: string;
  stoppedAt?: string;
  stopReason?: string;
  stopForced?: boolean;
  /** executor 相机子进程最后一次取帧错误，例如 Failed to get latest image */
  lastError?: {
    stage?: string;
    type?: string;
    message?: string;
    at?: string;
  } | null;
}

export interface PointRecordingCameraPreviewFrameEvent {
  sessionId: string;
  frame: RobotCameraCaptureFrame;
  frameCount: number;
  error?: string;
}
