import {
  DEFAULT_ROBOT_CAMERA_CAPTURE_FRAME_TOPIC_TEMPLATE,
  DEFAULT_ROBOT_CAMERA_CAPTURE_START_REQUEST_TOPIC,
  DEFAULT_ROBOT_CAMERA_CAPTURE_START_RESPONSE_TOPIC,
  DEFAULT_ROBOT_CAMERA_CAPTURE_STOP_REQUEST_TOPIC,
  DEFAULT_ROBOT_CAMERA_CAPTURE_STOP_RESPONSE_TOPIC,
  DEFAULT_ROBOT_HIGH_PRECISION_MAPS_REQUEST_TOPIC,
  DEFAULT_ROBOT_HIGH_PRECISION_MAPS_RESPONSE_TOPIC,
  DEFAULT_ROBOT_CURRENT_POSE_REQUEST_TOPIC,
  DEFAULT_ROBOT_CURRENT_POSE_RESPONSE_TOPIC,
  DEFAULT_ROBOT_IDENTITY_REQUEST_TOPIC,
  DEFAULT_ROBOT_IDENTITY_RESPONSE_TOPIC,
  DEFAULT_ROBOT_CAMERA_FRAME_REQUEST_TOPIC,
  DEFAULT_ROBOT_CAMERA_FRAME_RESPONSE_TOPIC,
  DEFAULT_ROBOT_CAMERA_CALIBRATION_REQUEST_TOPIC,
  DEFAULT_ROBOT_CAMERA_CALIBRATION_RESPONSE_TOPIC,
  DEFAULT_QR_MAPPING_PROJECT_PATH_REQUEST_TOPIC,
  DEFAULT_QR_MAPPING_PROJECT_PATH_RESPONSE_TOPIC,
  DEFAULT_QR_MAPPING_PROJECT_LIST_REQUEST_TOPIC,
  DEFAULT_QR_MAPPING_PROJECT_LIST_RESPONSE_TOPIC,
  DEFAULT_QR_MAPPING_PROJECT_SNAPSHOT_REQUEST_TOPIC,
  DEFAULT_QR_MAPPING_PROJECT_SNAPSHOT_RESPONSE_TOPIC,
  DEFAULT_QR_MAPPING_CAPTURE_START_REQUEST_TOPIC,
  DEFAULT_QR_MAPPING_CAPTURE_START_RESPONSE_TOPIC,
  DEFAULT_QR_MAPPING_CAPTURE_STOP_REQUEST_TOPIC,
  DEFAULT_QR_MAPPING_CAPTURE_STOP_RESPONSE_TOPIC,
  DEFAULT_QR_MAPPING_CAPTURE_FRAME_TOPIC_TEMPLATE,
  DEFAULT_QR_MAPPING_BUILD_MAP_REQUEST_TOPIC,
  DEFAULT_QR_MAPPING_BUILD_MAP_RESPONSE_TOPIC,
  DEFAULT_QR_MAPPING_DELETE_MAP_REQUEST_TOPIC,
  DEFAULT_QR_MAPPING_DELETE_MAP_RESPONSE_TOPIC,
  DEFAULT_QR_MAPPING_PCD_PREVIEW_REQUEST_TOPIC,
  DEFAULT_QR_MAPPING_PCD_PREVIEW_RESPONSE_TOPIC,
  DEFAULT_POINT_RECORDING_SAVE_INITIAL_PHOTO_REQUEST_TOPIC,
  DEFAULT_POINT_RECORDING_SAVE_INITIAL_PHOTO_RESPONSE_TOPIC,
  DEFAULT_POINT_RECORDING_SAVE_TARGET_REQUEST_TOPIC,
  DEFAULT_POINT_RECORDING_SAVE_TARGET_RESPONSE_TOPIC,
  DEFAULT_POINT_RECORDING_DELETE_INITIAL_PHOTO_REQUEST_TOPIC,
  DEFAULT_POINT_RECORDING_DELETE_INITIAL_PHOTO_RESPONSE_TOPIC,
  DEFAULT_POINT_RECORDING_DELETE_TARGET_REQUEST_TOPIC,
  DEFAULT_POINT_RECORDING_DELETE_TARGET_RESPONSE_TOPIC,
  DEFAULT_POINT_RECORDING_SUBMIT_REQUEST_TOPIC,
  DEFAULT_POINT_RECORDING_SUBMIT_RESPONSE_TOPIC,
  DEFAULT_TASKFLOW_CANCEL_TOPIC_TEMPLATE,
  DEFAULT_TASKFLOW_INPUT_TOPIC,
  DEFAULT_TASKFLOW_STATUS_TOPIC_FILTER,
  DEFAULT_TASKFLOW_STATUS_TOPIC_TEMPLATE,
} from "@geniestudio/shared";

export const getTaskflowInputTopic = (): string =>
  readTopicEnv("TASKFLOW_INPUT_TOPIC", DEFAULT_TASKFLOW_INPUT_TOPIC);

export const getTaskflowCancelTopicTemplate = (): string => {
  const explicitTemplate = readTopicEnv("TASKFLOW_CANCEL_TOPIC_TEMPLATE", "");
  if (explicitTemplate) {
    return explicitTemplate;
  }

  const filter = readTopicEnv("TASKFLOW_CANCEL_TOPIC_FILTER", "");
  if (filter.includes("+")) {
    // executor 订阅的是通配 filter；客户端发布时用 executionId 替换单层通配符。
    return filter.replace("+", "{executionId}");
  }

  return filter || DEFAULT_TASKFLOW_CANCEL_TOPIC_TEMPLATE;
};

export const buildConfiguredTaskflowCancelTopic = (executionId: string): string => {
  const template = getTaskflowCancelTopicTemplate();
  if (template.includes("{executionId}")) {
    return template.replace("{executionId}", executionId);
  }
  if (template.includes("{appExecutionId}")) {
    return template.replace("{appExecutionId}", executionId);
  }
  return template;
};

export const getTaskflowStatusTopicTemplate = (): string =>
  readTopicEnv("TASKFLOW_STATUS_TOPIC_TEMPLATE", DEFAULT_TASKFLOW_STATUS_TOPIC_TEMPLATE);

export const getTaskflowStatusTopicFilter = (): string => {
  const explicitFilter = readTopicEnv("TASKFLOW_STATUS_TOPIC_FILTER", "");
  if (explicitFilter) {
    return explicitFilter;
  }

  const template = getTaskflowStatusTopicTemplate();
  return template.includes("{aid}")
    ? template.replace("{aid}", "+")
    : DEFAULT_TASKFLOW_STATUS_TOPIC_FILTER;
};

export const buildConfiguredTaskflowStatusTopic = (aid: string): string => {
  const template = getTaskflowStatusTopicTemplate();
  return template.includes("{aid}") ? template.replace("{aid}", aid) : template;
};

export const getRobotCurrentPoseRequestTopic = (): string =>
  readTopicEnv("ROBOT_CURRENT_POSE_REQUEST_TOPIC", DEFAULT_ROBOT_CURRENT_POSE_REQUEST_TOPIC);

export const getRobotCurrentPoseResponseTopic = (): string =>
  readTopicEnv("ROBOT_CURRENT_POSE_RESPONSE_TOPIC", DEFAULT_ROBOT_CURRENT_POSE_RESPONSE_TOPIC);

export const getRobotIdentityRequestTopic = (): string =>
  readTopicEnv("ROBOT_IDENTITY_REQUEST_TOPIC", DEFAULT_ROBOT_IDENTITY_REQUEST_TOPIC);

export const getRobotIdentityResponseTopic = (): string =>
  readTopicEnv("ROBOT_IDENTITY_RESPONSE_TOPIC", DEFAULT_ROBOT_IDENTITY_RESPONSE_TOPIC);

export const getRobotCameraFrameRequestTopic = (): string =>
  readTopicEnv("ROBOT_CAMERA_FRAME_REQUEST_TOPIC", DEFAULT_ROBOT_CAMERA_FRAME_REQUEST_TOPIC);

export const getRobotCameraFrameResponseTopic = (): string =>
  readTopicEnv("ROBOT_CAMERA_FRAME_RESPONSE_TOPIC", DEFAULT_ROBOT_CAMERA_FRAME_RESPONSE_TOPIC);

export const getRobotCameraCalibrationRequestTopic = (): string =>
  readTopicEnv(
    "ROBOT_CAMERA_CALIBRATION_REQUEST_TOPIC",
    DEFAULT_ROBOT_CAMERA_CALIBRATION_REQUEST_TOPIC,
  );

export const getRobotCameraCalibrationResponseTopic = (): string =>
  readTopicEnv(
    "ROBOT_CAMERA_CALIBRATION_RESPONSE_TOPIC",
    DEFAULT_ROBOT_CAMERA_CALIBRATION_RESPONSE_TOPIC,
  );

export const getRobotCameraCaptureStartRequestTopic = (): string =>
  readTopicEnv(
    "ROBOT_CAMERA_CAPTURE_START_REQUEST_TOPIC",
    DEFAULT_ROBOT_CAMERA_CAPTURE_START_REQUEST_TOPIC,
  );

export const getRobotCameraCaptureStartResponseTopic = (): string =>
  readTopicEnv(
    "ROBOT_CAMERA_CAPTURE_START_RESPONSE_TOPIC",
    DEFAULT_ROBOT_CAMERA_CAPTURE_START_RESPONSE_TOPIC,
  );

export const getRobotCameraCaptureStopRequestTopic = (): string =>
  readTopicEnv(
    "ROBOT_CAMERA_CAPTURE_STOP_REQUEST_TOPIC",
    DEFAULT_ROBOT_CAMERA_CAPTURE_STOP_REQUEST_TOPIC,
  );

export const getRobotCameraCaptureStopResponseTopic = (): string =>
  readTopicEnv(
    "ROBOT_CAMERA_CAPTURE_STOP_RESPONSE_TOPIC",
    DEFAULT_ROBOT_CAMERA_CAPTURE_STOP_RESPONSE_TOPIC,
  );

export const buildRobotCameraCaptureFrameTopic = (sessionId: string): string => {
  const template = readTopicEnv(
    "ROBOT_CAMERA_CAPTURE_FRAME_TOPIC_TEMPLATE",
    DEFAULT_ROBOT_CAMERA_CAPTURE_FRAME_TOPIC_TEMPLATE,
  );
  return template.replace("{sessionId}", sessionId);
};

export const getRobotHighPrecisionMapsRequestTopic = (): string =>
  readTopicEnv(
    "ROBOT_HIGH_PRECISION_MAPS_REQUEST_TOPIC",
    DEFAULT_ROBOT_HIGH_PRECISION_MAPS_REQUEST_TOPIC,
  );

export const getRobotHighPrecisionMapsResponseTopic = (): string =>
  readTopicEnv(
    "ROBOT_HIGH_PRECISION_MAPS_RESPONSE_TOPIC",
    DEFAULT_ROBOT_HIGH_PRECISION_MAPS_RESPONSE_TOPIC,
  );

export const getQrMappingProjectPathRequestTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_PROJECT_PATH_REQUEST_TOPIC",
    DEFAULT_QR_MAPPING_PROJECT_PATH_REQUEST_TOPIC,
  );

export const getQrMappingProjectPathResponseTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_PROJECT_PATH_RESPONSE_TOPIC",
    DEFAULT_QR_MAPPING_PROJECT_PATH_RESPONSE_TOPIC,
  );

export const getQrMappingProjectSnapshotRequestTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_PROJECT_SNAPSHOT_REQUEST_TOPIC",
    DEFAULT_QR_MAPPING_PROJECT_SNAPSHOT_REQUEST_TOPIC,
  );

export const getQrMappingProjectSnapshotResponseTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_PROJECT_SNAPSHOT_RESPONSE_TOPIC",
    DEFAULT_QR_MAPPING_PROJECT_SNAPSHOT_RESPONSE_TOPIC,
  );

export const getQrMappingProjectListRequestTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_PROJECT_LIST_REQUEST_TOPIC",
    DEFAULT_QR_MAPPING_PROJECT_LIST_REQUEST_TOPIC,
  );

export const getQrMappingProjectListResponseTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_PROJECT_LIST_RESPONSE_TOPIC",
    DEFAULT_QR_MAPPING_PROJECT_LIST_RESPONSE_TOPIC,
  );

export const getQrMappingCaptureStartRequestTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_CAPTURE_START_REQUEST_TOPIC",
    DEFAULT_QR_MAPPING_CAPTURE_START_REQUEST_TOPIC,
  );

export const getQrMappingCaptureStartResponseTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_CAPTURE_START_RESPONSE_TOPIC",
    DEFAULT_QR_MAPPING_CAPTURE_START_RESPONSE_TOPIC,
  );

export const getQrMappingCaptureStopRequestTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_CAPTURE_STOP_REQUEST_TOPIC",
    DEFAULT_QR_MAPPING_CAPTURE_STOP_REQUEST_TOPIC,
  );

export const getQrMappingCaptureStopResponseTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_CAPTURE_STOP_RESPONSE_TOPIC",
    DEFAULT_QR_MAPPING_CAPTURE_STOP_RESPONSE_TOPIC,
  );

export const buildQrMappingCaptureFrameTopic = (sessionId: string): string => {
  const template = readTopicEnv(
    "QR_MAPPING_CAPTURE_FRAME_TOPIC_TEMPLATE",
    DEFAULT_QR_MAPPING_CAPTURE_FRAME_TOPIC_TEMPLATE,
  );
  return template.replace("{sessionId}", sessionId);
};

export const getQrMappingBuildMapRequestTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_BUILD_MAP_REQUEST_TOPIC",
    DEFAULT_QR_MAPPING_BUILD_MAP_REQUEST_TOPIC,
  );

export const getQrMappingBuildMapResponseTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_BUILD_MAP_RESPONSE_TOPIC",
    DEFAULT_QR_MAPPING_BUILD_MAP_RESPONSE_TOPIC,
  );

export const getQrMappingDeleteMapRequestTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_DELETE_MAP_REQUEST_TOPIC",
    DEFAULT_QR_MAPPING_DELETE_MAP_REQUEST_TOPIC,
  );

export const getQrMappingDeleteMapResponseTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_DELETE_MAP_RESPONSE_TOPIC",
    DEFAULT_QR_MAPPING_DELETE_MAP_RESPONSE_TOPIC,
  );

export const getQrMappingPcdPreviewRequestTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_PCD_PREVIEW_REQUEST_TOPIC",
    DEFAULT_QR_MAPPING_PCD_PREVIEW_REQUEST_TOPIC,
  );

export const getQrMappingPcdPreviewResponseTopic = (): string =>
  readTopicEnv(
    "QR_MAPPING_PCD_PREVIEW_RESPONSE_TOPIC",
    DEFAULT_QR_MAPPING_PCD_PREVIEW_RESPONSE_TOPIC,
  );

export const getPointRecordingSaveTargetRequestTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_SAVE_TARGET_REQUEST_TOPIC",
    DEFAULT_POINT_RECORDING_SAVE_TARGET_REQUEST_TOPIC,
  );

export const getPointRecordingSaveTargetResponseTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_SAVE_TARGET_RESPONSE_TOPIC",
    DEFAULT_POINT_RECORDING_SAVE_TARGET_RESPONSE_TOPIC,
  );

export const getPointRecordingSaveInitialPhotoRequestTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_SAVE_INITIAL_PHOTO_REQUEST_TOPIC",
    DEFAULT_POINT_RECORDING_SAVE_INITIAL_PHOTO_REQUEST_TOPIC,
  );

export const getPointRecordingSaveInitialPhotoResponseTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_SAVE_INITIAL_PHOTO_RESPONSE_TOPIC",
    DEFAULT_POINT_RECORDING_SAVE_INITIAL_PHOTO_RESPONSE_TOPIC,
  );

export const getPointRecordingDeleteTargetRequestTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_DELETE_TARGET_REQUEST_TOPIC",
    DEFAULT_POINT_RECORDING_DELETE_TARGET_REQUEST_TOPIC,
  );

export const getPointRecordingDeleteTargetResponseTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_DELETE_TARGET_RESPONSE_TOPIC",
    DEFAULT_POINT_RECORDING_DELETE_TARGET_RESPONSE_TOPIC,
  );

export const getPointRecordingDeleteInitialPhotoRequestTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_DELETE_INITIAL_PHOTO_REQUEST_TOPIC",
    DEFAULT_POINT_RECORDING_DELETE_INITIAL_PHOTO_REQUEST_TOPIC,
  );

export const getPointRecordingDeleteInitialPhotoResponseTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_DELETE_INITIAL_PHOTO_RESPONSE_TOPIC",
    DEFAULT_POINT_RECORDING_DELETE_INITIAL_PHOTO_RESPONSE_TOPIC,
  );

export const getPointRecordingSubmitRequestTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_SUBMIT_REQUEST_TOPIC",
    DEFAULT_POINT_RECORDING_SUBMIT_REQUEST_TOPIC,
  );

export const getPointRecordingSubmitResponseTopic = (): string =>
  readTopicEnv(
    "POINT_RECORDING_SUBMIT_RESPONSE_TOPIC",
    DEFAULT_POINT_RECORDING_SUBMIT_RESPONSE_TOPIC,
  );

const readTopicEnv = (key: string, fallback: string): string => process.env[key]?.trim() || fallback;
