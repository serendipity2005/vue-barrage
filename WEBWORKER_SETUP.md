# WebWorker 设置说明

## 问题解决

### "Cannot use import statement outside a module" 错误

这个错误是因为 WebWorker 文件需要正确的模块配置。我已经修复了这个问题：

## 修复内容

### 1. WebWorker 文件优化

- 移除了 ES6 import 语句
- 使用动态导入 `await import()` 来加载 TensorFlow 模块
- 修复了 OffscreenCanvas 兼容性问题
- 使用 HTMLCanvasElement 替代 OffscreenCanvas

### 2. 主文件更新

- 添加了详细的调试日志
- 改进了错误处理机制
- 优化了 Worker 通信

### 3. Vite 配置

- 确保 WebWorker 支持已启用
- 使用 `{ type: "module" }` 创建 Worker

## 使用方法

### 基本使用

```typescript
import { useTensorFlowBody } from "./composables/tensorFlowBody";

const { beforeFrameRender, getModelStatus } = useTensorFlowBody(
  video,
  currentVideoItem,
  barrageRenderer
);

// 监控状态
const status = getModelStatus();
console.log("Worker ready:", status.hasModel);
console.log("Current FPS:", status.currentFps);
```

### 调试模式

在浏览器控制台中查看以下日志：

- `Creating WebWorker...` - Worker 创建
- `✅ Worker model ready` - 模型初始化成功
- `Worker message: SEGMENTATION_RESULT` - 分割结果
- `Current FPS: XX` - 性能监控

## 性能优化

### 预期效果

- **FPS 提升**：从 6fps → 60fps 左右
- **主线程释放**：TensorFlow 计算在 Worker 中执行
- **内存优化**：减少主线程内存压力

### 配置调优

在 `performance-config.ts` 中调整参数：

```typescript
export const defaultPerformanceConfig: PerformanceConfig = {
  targetFps: 60,
  minProcessInterval: 16, // 60fps
  maxFrameSkip: 3,
  internalResolution: "low",
  segmentationThreshold: 0.5,
  maxDetections: 1,
};
```

## 故障排除

### 常见问题

1. **Worker 创建失败**

   - 检查浏览器是否支持 WebWorker
   - 确认 Vite 配置正确

2. **模型加载失败**

   - 检查网络连接
   - 确认 TensorFlow 依赖已安装

3. **分割效果不佳**
   - 调整 `segmentationThreshold`
   - 修改 `internalResolution`

### 调试步骤

1. 打开浏览器开发者工具
2. 查看 Console 标签页的日志
3. 检查 Network 标签页的模型加载
4. 使用 `getModelStatus()` 监控状态

## 浏览器兼容性

- Chrome 80+
- Firefox 75+
- Safari 13.1+
- Edge 80+

## 注意事项

1. **HTTPS 要求**：某些浏览器需要 HTTPS 才能使用 WebWorker
2. **内存限制**：Worker 有内存限制，避免处理过大的图像
3. **错误恢复**：Worker 崩溃时会自动重新初始化
4. **性能监控**：建议在生产环境中关闭调试日志

## 测试

使用测试文件验证 Worker 是否正常工作：

```typescript
import { testWorker } from "./composables/test-worker";

// 在组件中调用
testWorker(); // 返回 true 表示Worker创建成功
```
