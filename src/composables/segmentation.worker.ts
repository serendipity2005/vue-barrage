/**
 * 人体分割 Web Worker
 * 在独立线程中执行 TensorFlow 分割，不阻塞主线程渲染
 */
import * as bodySegmentation from "@tensorflow-models/body-segmentation";
import "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-webgl";
import "@mediapipe/selfie_segmentation";

let model: bodySegmentation.BodySegmenter | null = null;
let isProcessing = false;

// 初始化模型
async function initModel() {
  if (model) return model;

  model = await bodySegmentation.createSegmenter(
    bodySegmentation.SupportedModels.MediaPipeSelfieSegmentation,
    {
      runtime: "tfjs", //tfjs 运行时
      modelType: "landscape", // 改为 landscape，精度更高（比 general 好）
      //   solutionPath: "https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation",
    }
  );

  console.log("[Worker] Model initialized");
  return model;
}

// 处理分割请求
async function processSegmentation(
  imageData: ImageData,
  config: {
    width: number;
    height: number;
    videoRenderWidth: number;
    videoRenderHeight: number;
    isWidthSame: boolean;
    dpr: number;
    canvasWidth: number;
    canvasHeight: number;
  }
) {
  if (isProcessing) return null;
  isProcessing = true;

  try {
    const segmenter = await initModel();

    // 创建 OffscreenCanvas 用于处理
    const offscreen = new OffscreenCanvas(config.width, config.height);
    const ctx = offscreen.getContext("2d")!;
    ctx.putImageData(imageData, 0, 0);

    // 执行分割
    const segmentation = await segmenter.segmentPeople(offscreen as any, {
      flipHorizontal: false,
      internalResolution: "medium",
      segmentationThreshold: 0.5,
      maxDetections: 1,
    });

    if (!segmentation || segmentation.length === 0) {
      return null;
    }

    // 生成二进制遮罩
    const mask = await bodySegmentation.toBinaryMask(
      segmentation,
      { r: 255, g: 255, b: 255, a: 255 },
      { r: 0, g: 0, b: 0, a: 0 }
    );

    // 创建遮罩 canvas
    const maskCanvas = new OffscreenCanvas(mask.width, mask.height);
    const maskCtx = maskCanvas.getContext("2d")!;
    maskCtx.putImageData(mask, 0, 0);

    // 创建映射 canvas
    const mappingCanvas = new OffscreenCanvas(config.canvasWidth, config.canvasHeight);
    const mappingCtx = mappingCanvas.getContext("2d")!;

    const scaledWidth = config.videoRenderWidth * config.dpr;
    const scaledHeight = config.videoRenderHeight * config.dpr;
    const offsetX = !config.isWidthSame ? (config.canvasWidth - scaledWidth) / 2 : 0;
    const offsetY = config.isWidthSame ? (config.canvasHeight - scaledHeight) / 2 : 0;

    mappingCtx.drawImage(
      maskCanvas,
      0,
      0,
      maskCanvas.width,
      maskCanvas.height,
      offsetX,
      offsetY,
      scaledWidth,
      scaledHeight
    );

    const scaledMaskData = mappingCtx.getImageData(0, 0, config.canvasWidth, config.canvasHeight);

    // 处理原始图像数据
    const resultData = new Uint8ClampedArray(imageData.data);
    const maskDataArray = scaledMaskData.data;
    const pixelCount = resultData.length / 4;

    for (let i = 0; i < pixelCount; i++) {
      const pixelIndex = i * 4;
      if (maskDataArray[pixelIndex] < 100) {
        resultData[pixelIndex + 3] = 0;
      }
    }

    return new ImageData(resultData, config.canvasWidth, config.canvasHeight);
  } catch (error) {
    console.error("[Worker] Segmentation error:", error);
    return null;
  } finally {
    isProcessing = false;
  }
}

// 监听主线程消息
self.onmessage = async (e: MessageEvent) => {
  const { type, imageData, config } = e.data;

  if (type === "init") {
    await initModel();
    self.postMessage({ type: "ready" });
  } else if (type === "segment") {
    const result = await processSegmentation(imageData, config);
    self.postMessage({ type: "result", mask: result }, result ? [result.data.buffer] : []);
  }
};
