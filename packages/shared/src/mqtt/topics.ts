export const SELF_MQTT_TOPIC_NAMESPACE = "gsa/self";

export const DEFAULT_TASKFLOW_INPUT_TOPIC = `${SELF_MQTT_TOPIC_NAMESPACE}/taskflow_yaml`;
export const DEFAULT_TASKFLOW_CANCEL_TOPIC_TEMPLATE =
  `${SELF_MQTT_TOPIC_NAMESPACE}/taskflow/{executionId}/cancel`;
export const DEFAULT_TASKFLOW_STATUS_TOPIC_TEMPLATE = `${SELF_MQTT_TOPIC_NAMESPACE}/{aid}/status`;
export const DEFAULT_TASKFLOW_STATUS_TOPIC_FILTER = `${SELF_MQTT_TOPIC_NAMESPACE}/+/status`;

export const DEFAULT_ROBOT_CURRENT_POSE_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_current_pose/request`;
export const DEFAULT_ROBOT_CURRENT_POSE_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_current_pose/response`;

export const DEFAULT_ROBOT_IDENTITY_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_robot_identity/request`;
export const DEFAULT_ROBOT_IDENTITY_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_robot_identity/response`;

export const DEFAULT_ROBOT_CAMERA_FRAME_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_camera_frame/request`;
export const DEFAULT_ROBOT_CAMERA_FRAME_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_camera_frame/response`;

export const DEFAULT_ROBOT_CAMERA_CALIBRATION_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_camera_calibration/request`;
export const DEFAULT_ROBOT_CAMERA_CALIBRATION_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_camera_calibration/response`;

export const DEFAULT_ROBOT_CAMERA_CAPTURE_START_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/camera_capture/start/request`;
export const DEFAULT_ROBOT_CAMERA_CAPTURE_START_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/camera_capture/start/response`;
export const DEFAULT_ROBOT_CAMERA_CAPTURE_STOP_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/camera_capture/stop/request`;
export const DEFAULT_ROBOT_CAMERA_CAPTURE_STOP_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/camera_capture/stop/response`;
export const DEFAULT_ROBOT_CAMERA_CAPTURE_FRAME_TOPIC_TEMPLATE =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/camera_capture/{sessionId}/frame`;

export const DEFAULT_ROBOT_HIGH_PRECISION_MAPS_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_high_precision_maps/request`;
export const DEFAULT_ROBOT_HIGH_PRECISION_MAPS_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/state/get_high_precision_maps/response`;

export const DEFAULT_QR_MAPPING_PROJECT_PATH_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/get_qr_project_path/request`;
export const DEFAULT_QR_MAPPING_PROJECT_PATH_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/get_qr_project_path/response`;
export const DEFAULT_QR_MAPPING_PROJECT_SNAPSHOT_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/get_qr_project_snapshot/request`;
export const DEFAULT_QR_MAPPING_PROJECT_SNAPSHOT_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/get_qr_project_snapshot/response`;
export const DEFAULT_QR_MAPPING_PROJECT_LIST_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/list_qr_projects/request`;
export const DEFAULT_QR_MAPPING_PROJECT_LIST_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/list_qr_projects/response`;
export const DEFAULT_QR_MAPPING_CAPTURE_START_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/start_capture/request`;
export const DEFAULT_QR_MAPPING_CAPTURE_START_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/start_capture/response`;
export const DEFAULT_QR_MAPPING_CAPTURE_STOP_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/stop_capture/request`;
export const DEFAULT_QR_MAPPING_CAPTURE_STOP_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/stop_capture/response`;
export const DEFAULT_QR_MAPPING_CAPTURE_FRAME_TOPIC_TEMPLATE =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/capture/{sessionId}/frame`;
export const DEFAULT_QR_MAPPING_BUILD_MAP_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/build_map/request`;
export const DEFAULT_QR_MAPPING_BUILD_MAP_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/build_map/response`;
export const DEFAULT_QR_MAPPING_DELETE_MAP_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/delete_map/request`;
export const DEFAULT_QR_MAPPING_DELETE_MAP_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/delete_map/response`;
export const DEFAULT_QR_MAPPING_PCD_PREVIEW_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/read_pcd_preview/request`;
export const DEFAULT_QR_MAPPING_PCD_PREVIEW_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/read_pcd_preview/response`;
export const DEFAULT_POINT_RECORDING_SAVE_TARGET_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/save_target_point/request`;
export const DEFAULT_POINT_RECORDING_SAVE_TARGET_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/save_target_point/response`;
export const DEFAULT_POINT_RECORDING_SAVE_INITIAL_PHOTO_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/save_initial_photo_point/request`;
export const DEFAULT_POINT_RECORDING_SAVE_INITIAL_PHOTO_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/save_initial_photo_point/response`;
export const DEFAULT_POINT_RECORDING_DELETE_TARGET_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/delete_target_point/request`;
export const DEFAULT_POINT_RECORDING_DELETE_TARGET_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/delete_target_point/response`;
export const DEFAULT_POINT_RECORDING_DELETE_INITIAL_PHOTO_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/delete_initial_photo_point/request`;
export const DEFAULT_POINT_RECORDING_DELETE_INITIAL_PHOTO_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/delete_initial_photo_point/response`;
export const DEFAULT_POINT_RECORDING_SUBMIT_REQUEST_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/submit_point_recording/request`;
export const DEFAULT_POINT_RECORDING_SUBMIT_RESPONSE_TOPIC =
  `${SELF_MQTT_TOPIC_NAMESPACE}/robot/qr_mapping/submit_point_recording/response`;

export const buildTaskflowStatusTopicFromAid = (aid: string): string =>
  DEFAULT_TASKFLOW_STATUS_TOPIC_TEMPLATE.replace("{aid}", aid);

export const buildTaskflowCancelTopicFromExecutionId = (executionId: string): string =>
  DEFAULT_TASKFLOW_CANCEL_TOPIC_TEMPLATE.replace("{executionId}", executionId);

export const buildRobotCameraCaptureFrameTopic = (sessionId: string): string =>
  DEFAULT_ROBOT_CAMERA_CAPTURE_FRAME_TOPIC_TEMPLATE.replace("{sessionId}", sessionId);

export const buildQrMappingCaptureFrameTopic = (sessionId: string): string =>
  DEFAULT_QR_MAPPING_CAPTURE_FRAME_TOPIC_TEMPLATE.replace("{sessionId}", sessionId);
