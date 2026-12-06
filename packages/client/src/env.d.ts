/// <reference types="vite/client" />

import type {
  Application,
  ApplicationQuery,
  AppLanguage,
  CreateApplicationInput,
  DesktopInfo,
  ExecuteWorkflowInput,
  ExecuteWorkflowNodeInput,
  ExecutionNodeResult,
  ExecutionQuery,
  ExecutionRecord,
  MqttClientConfig,
  MqttConnectionOptions,
  MqttEvent,
  MqttStatus,
  Page,
  PointRecordingCameraPreviewFrameEvent,
  PointRecordingDeletePointInput,
  PointRecordingDeletePointResult,
  PointRecordingSaveInitialPhotoPointInput,
  PointRecordingSaveInitialPhotoPointResult,
  PointRecordingSaveTargetPointInput,
  PointRecordingSaveTargetPointResult,
  PointRecordingStartCameraPreviewInput,
  PointRecordingStartCameraPreviewResult,
  PointRecordingStopCameraPreviewInput,
  PointRecordingStopCameraPreviewResult,
  PointRecordingSubmitInput,
  PointRecordingSubmitResult,
  ProgressEvent,
  PublishTaskflowYamlInput,
  QrMappingBuildMapInput,
  QrMappingCameraCaptureFrameEvent,
  QrMappingDeleteMapInput,
  QrMappingDeleteMapResult,
  QrMappingMapRecord,
  QrMappingPcdPreview,
  QrMappingPcdPreviewInput,
  QrMappingProjectList,
  QrMappingProjectListInput,
  QrMappingProjectPathInput,
  QrMappingProjectPaths,
  QrMappingProjectSnapshot,
  QrMappingProjectSnapshotInput,
  QrMappingStartCameraCaptureInput,
  QrMappingStartCameraCaptureResult,
  QrMappingStopCameraCaptureInput,
  QrMappingStopCameraCaptureResult,
  Result,
  RobotCameraFrameInput,
  RobotCameraFrameSnapshot,
  RobotCameraCalibrationInput,
  RobotCameraCalibrationSnapshot,
  RobotCurrentPoseSnapshot,
  RobotGdkRecoveryConfirmInput,
  RobotGdkRecoveryConfirmationSnapshot,
  RobotGdkRecoveryState,
  RobotHighPrecisionMapInput,
  RobotHighPrecisionMapSnapshot,
  RobotIdentityInput,
  RobotIdentitySnapshot,
  SelectedTaskflowYamlFile,
  StopWorkflowInput,
  UpdateApplicationInput,
  WorkflowNodeDefinition,
} from "@geniestudio/shared";

interface DesktopApi {
  platform: NodeJS.Platform;
  getInfo: () => Promise<Result<DesktopInfo>>;
  setLanguage: (language: AppLanguage) => Promise<Result<void>>;
  selectTaskflowYamlFile: () => Promise<Result<SelectedTaskflowYamlFile | null>>;
}

interface DbApi {
  addApplication: (input: CreateApplicationInput) => Promise<Result<string>>;
  listApplications: (query?: ApplicationQuery) => Promise<Result<Page<Application>>>;
  getApplicationById: (id: string) => Promise<Result<Application>>;
  updateApplication: (input: UpdateApplicationInput) => Promise<Result<void>>;
  deleteApplication: (id: string) => Promise<Result<void>>;
}

interface NodeApi {
  listNodeDefinitions: () => Promise<Result<WorkflowNodeDefinition[]>>;
}

interface RobotApi {
  getCurrentPose: () => Promise<Result<RobotCurrentPoseSnapshot>>;
  getGdkRecoveryState: () => Promise<Result<RobotGdkRecoveryState>>;
  confirmGdkRecovery: (
    input?: RobotGdkRecoveryConfirmInput,
  ) => Promise<Result<RobotGdkRecoveryConfirmationSnapshot>>;
  getRobotIdentity: (input?: RobotIdentityInput) => Promise<Result<RobotIdentitySnapshot>>;
  captureCameraFrame: (input?: RobotCameraFrameInput) => Promise<Result<RobotCameraFrameSnapshot>>;
  getCameraCalibration: (
    input?: RobotCameraCalibrationInput,
  ) => Promise<Result<RobotCameraCalibrationSnapshot>>;
  getHighPrecisionMaps: (
    input?: RobotHighPrecisionMapInput,
  ) => Promise<Result<RobotHighPrecisionMapSnapshot>>;
}

interface QrMappingApi {
  buildMap: (input: QrMappingBuildMapInput) => Promise<Result<QrMappingMapRecord>>;
  listMaps: (input: QrMappingProjectPathInput) => Promise<Result<QrMappingMapRecord[]>>;
  deleteMap: (input: QrMappingDeleteMapInput) => Promise<Result<QrMappingDeleteMapResult>>;
  readMapPcdPreview: (
    input: QrMappingPcdPreviewInput,
  ) => Promise<Result<QrMappingPcdPreview>>;
  startCameraCapture: (
    input: QrMappingStartCameraCaptureInput,
  ) => Promise<Result<QrMappingStartCameraCaptureResult>>;
  stopCameraCapture: (
    input: QrMappingStopCameraCaptureInput,
  ) => Promise<Result<QrMappingStopCameraCaptureResult>>;
  getProjectPath: (input: QrMappingProjectPathInput) => Promise<Result<QrMappingProjectPaths>>;
  listProjects: (input: QrMappingProjectListInput) => Promise<Result<QrMappingProjectList>>;
  getProjectSnapshot: (
    input: QrMappingProjectSnapshotInput,
  ) => Promise<Result<QrMappingProjectSnapshot>>;
  onCameraCaptureFrame: (callback: (event: QrMappingCameraCaptureFrameEvent) => void) => () => void;
}

interface PointRecordingApi {
  saveTargetPoint: (
    input: PointRecordingSaveTargetPointInput,
  ) => Promise<Result<PointRecordingSaveTargetPointResult>>;
  saveInitialPhotoPoint: (
    input: PointRecordingSaveInitialPhotoPointInput,
  ) => Promise<Result<PointRecordingSaveInitialPhotoPointResult>>;
  deleteTargetPoint: (
    input: PointRecordingDeletePointInput,
  ) => Promise<Result<PointRecordingDeletePointResult>>;
  deleteInitialPhotoPoint: (
    input: PointRecordingDeletePointInput,
  ) => Promise<Result<PointRecordingDeletePointResult>>;
  submitRecording: (input: PointRecordingSubmitInput) => Promise<Result<PointRecordingSubmitResult>>;
  startCameraPreview: (
    input: PointRecordingStartCameraPreviewInput,
  ) => Promise<Result<PointRecordingStartCameraPreviewResult>>;
  stopCameraPreview: (
    input: PointRecordingStopCameraPreviewInput,
  ) => Promise<Result<PointRecordingStopCameraPreviewResult>>;
  onCameraPreviewFrame: (
    callback: (event: PointRecordingCameraPreviewFrameEvent) => void,
  ) => () => void;
}

interface MqttApi {
  getStatus: () => Promise<Result<MqttStatus>>;
  getConfig: () => Promise<Result<MqttClientConfig>>;
  connect: (input: MqttConnectionOptions) => Promise<Result<MqttStatus>>;
  disconnect: () => Promise<Result<MqttStatus>>;
  publishTaskflowYaml: (input: PublishTaskflowYamlInput) => Promise<Result<MqttEvent>>;
  onEvent: (callback: (event: MqttEvent) => void) => () => void;
}

interface WorkflowApi {
  execute: (input: ExecuteWorkflowInput) => Promise<Result<{ executionId: string }>>;
  executeNode: (input: ExecuteWorkflowNodeInput) => Promise<Result<{ executionId: string }>>;
  stop: (input: StopWorkflowInput) => Promise<Result<void>>;
  onProgress: (callback: (event: ProgressEvent) => void) => () => void;
}

interface ExecutionApi {
  list: (query?: ExecutionQuery) => Promise<Result<Page<ExecutionRecord>>>;
  get: (executionId: string) => Promise<Result<ExecutionRecord>>;
  getNodeResults: (executionId: string) => Promise<Result<ExecutionNodeResult[]>>;
}

declare global {
  interface Window {
    desktopApi?: DesktopApi;
    dbApi?: DbApi;
    nodeApi?: NodeApi;
    robotApi?: RobotApi;
    qrMappingApi?: QrMappingApi;
    pointRecordingApi?: PointRecordingApi;
    mqttApi?: MqttApi;
    workflowApi?: WorkflowApi;
    executionApi?: ExecutionApi;
  }
}

export {};
