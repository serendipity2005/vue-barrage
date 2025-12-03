// 性能优化配置
export interface PerformanceConfig {
  // 帧率控制
  targetFps: number;
  minProcessInterval: number;
  maxFrameSkip: number;

  // 分割参数
  internalResolution: "low" | "medium" | "high";
  segmentationThreshold: number;
  maxDetections: number;

  // 内存管理
  enableCanvasCaching: boolean;
  enableImageDataReuse: boolean;

  // 调试选项
  enableFpsMonitoring: boolean;
  enablePerformanceLogging: boolean;
}

// 默认配置 - 针对60fps优化
export const defaultPerformanceConfig: PerformanceConfig = {
  // 帧率控制
  targetFps: 60,
  minProcessInterval: 16, // 60fps = 16.67ms per frame
  maxFrameSkip: 3, // 最多跳过3帧

  // 分割参数 - 平衡性能和精度
  internalResolution: "low", // 低分辨率提升性能
  segmentationThreshold: 0.5, // 降低阈值提高敏感度
  maxDetections: 1, // 只检测一个人物

  // 内存管理
  enableCanvasCaching: true,
  enableImageDataReuse: true,

  // 调试选项
  enableFpsMonitoring: true,
  enablePerformanceLogging: false,
};

// 高性能配置 - 追求最高帧率
export const highPerformanceConfig: PerformanceConfig = {
  ...defaultPerformanceConfig,
  targetFps: 120,
  minProcessInterval: 8, // 120fps = 8.33ms per frame
  maxFrameSkip: 5,
  internalResolution: "low",
  segmentationThreshold: 0.4,
  enablePerformanceLogging: true,
};

// 高质量配置 - 追求最佳分割效果
export const highQualityConfig: PerformanceConfig = {
  ...defaultPerformanceConfig,
  targetFps: 30,
  minProcessInterval: 33, // 30fps = 33.33ms per frame
  maxFrameSkip: 1,
  internalResolution: "medium",
  segmentationThreshold: 0.6,
  maxDetections: 2,
};

// 根据设备性能自动选择配置
export const getOptimalConfig = (): PerformanceConfig => {
  // 检测设备性能
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  const isHighEnd = ctx ? ctx.getContextAttributes?.()?.willReadFrequently : false;

  // 检测WebGL支持
  const gl = canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
  const hasWebGL = !!gl;

  // 检测内存限制
  const memoryInfo = (performance as any).memory;
  const hasHighMemory = memoryInfo ? memoryInfo.jsHeapSizeLimit > 1000000000 : true; // 1GB

  if (hasWebGL && hasHighMemory && isHighEnd) {
    return highPerformanceConfig;
  } else if (hasWebGL && hasHighMemory) {
    return defaultPerformanceConfig;
  } else {
    return highQualityConfig;
  }
};
