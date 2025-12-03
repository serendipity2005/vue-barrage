# 性能优化说明

## 优化概述

将人体分割功能的FPS从6提升到60左右，主要通过以下优化实现：

## 主要优化点

### 1. WebWorker 多线程处理
- **问题**：TensorFlow模型推理在主线程执行，阻塞UI渲染
- **解决方案**：将人体分割计算移到WebWorker后台线程
- **效果**：主线程不再阻塞，UI渲染更流畅

### 2. 智能帧跳过机制
- **问题**：每帧都执行分割计算，造成性能浪费
- **解决方案**：
  - 时间间隔控制：最小处理间隔16ms（60fps）
  - 智能跳帧：最多跳过3帧，平衡性能和流畅度
  - 处理状态检查：避免帧堆积
- **效果**：减少不必要的计算，提升整体性能

### 3. Canvas操作优化
- **问题**：频繁创建和销毁Canvas对象
- **解决方案**：
  - 缓存grabCanvas和grabCtx
  - 复用临时Canvas对象
  - 优化ImageData处理流程
- **效果**：减少内存分配，降低GC压力

### 4. 模型参数优化
- **问题**：默认参数对性能不够友好
- **解决方案**：
  - `internalResolution: "low"` - 降低内部分辨率
  - `segmentationThreshold: 0.5` - 降低阈值提高敏感度
  - `maxDetections: 1` - 限制检测人数
- **效果**：显著提升推理速度

### 5. 性能配置系统
- **问题**：不同设备性能差异大，需要灵活配置
- **解决方案**：
  - 自动检测设备性能
  - 提供多种预设配置
  - 支持运行时调整
- **效果**：在不同设备上都能获得最佳性能

## 配置选项

### 默认配置（60fps）
```typescript
{
  targetFps: 60,
  minProcessInterval: 16,
  maxFrameSkip: 3,
  internalResolution: 'low',
  segmentationThreshold: 0.5,
  maxDetections: 1
}
```

### 高性能配置（120fps）
```typescript
{
  targetFps: 120,
  minProcessInterval: 8,
  maxFrameSkip: 5,
  internalResolution: 'low',
  segmentationThreshold: 0.4
}
```

### 高质量配置（30fps）
```typescript
{
  targetFps: 30,
  minProcessInterval: 33,
  maxFrameSkip: 1,
  internalResolution: 'medium',
  segmentationThreshold: 0.6,
  maxDetections: 2
}
```

## 性能监控

### FPS监控
- 实时显示当前FPS
- 与目标FPS对比
- 可配置是否启用

### 调试信息
- 处理状态监控
- 错误日志记录
- 性能指标统计

## 使用方法

### 基本使用
```typescript
const { beforeFrameRender, getModelStatus } = useTensorFlowBody(
  video,
  currentVideoItem,
  barrageRenderer
);

// 获取性能状态
const status = getModelStatus();
console.log(`FPS: ${status.currentFps}, Processing: ${status.isProcessing}`);
```

### 自定义配置
```typescript
// 在 performance-config.ts 中修改配置
export const customConfig: PerformanceConfig = {
  targetFps: 60,
  minProcessInterval: 16,
  // ... 其他配置
};
```

## 预期效果

- **FPS提升**：从6fps提升到60fps左右
- **CPU使用率**：降低主线程CPU占用
- **内存使用**：减少内存分配和GC压力
- **响应性**：UI更加流畅，减少卡顿

## 注意事项

1. **WebWorker兼容性**：确保浏览器支持WebWorker和OffscreenCanvas
2. **内存管理**：及时清理Worker和Canvas资源
3. **错误处理**：Worker崩溃时自动重新初始化
4. **性能调优**：根据实际设备性能调整配置参数

## 故障排除

### 常见问题

1. **Worker初始化失败**
   - 检查浏览器兼容性
   - 确认模块路径正确

2. **FPS仍然较低**
   - 调整`minProcessInterval`参数
   - 增加`maxFrameSkip`值
   - 降低`internalResolution`

3. **分割效果不佳**
   - 提高`segmentationThreshold`
   - 使用`medium`或`high`分辨率
   - 增加`maxDetections`

### 调试技巧

1. 启用性能日志：`enablePerformanceLogging: true`
2. 监控FPS变化：观察控制台输出
3. 检查Worker状态：使用`getModelStatus()`
4. 调整配置参数：根据实际效果微调
