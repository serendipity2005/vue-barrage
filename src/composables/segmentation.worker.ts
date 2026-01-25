/**
 * 人体分割 Web Worker
 * 在独立线程中执行 TensorFlow 分割，不阻塞主线程渲染
 *
 * 【后端对比笔记】
 * - WebGL: 兼容性好，单次分割 ~80-120ms
 * - WebGPU: 性能更强，单次分割 ~30-50ms，需要 Chrome 113+ / Edge 113+
 *
 * 【运行时对比笔记】
 * - mediapipe: 精度最高，但不支持 Worker（importScripts 限制）
 * - tfjs: 精度稍低，支持 Worker，可配合 WebGPU 使用
 *
 * 【模型类型对比笔记】
 * - general: 通用模型，对深色物体识别较好
 * - landscape: 横屏优化，精度更高
 */
import * as bodySegmentation from "@tensorflow-models/body-segmentation";
import * as tf from "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-webgpu"; // WebGPU 后端（优先使用）
import "@tensorflow/tfjs-backend-webgl"; // WebGL 后端（降级方案）
// import "@mediapipe/selfie_segmentation"; // mediapipe 运行时不支持 Worker

let model: bodySegmentation.BodySegmenter | null = null;
let isProcessing = false;
let currentBackend = "unknown";

// 【优化】复用 Canvas，减少 GC
let offscreenCanvas: OffscreenCanvas | null = null; //离屏画布
let offscreenCtx: OffscreenCanvasRenderingContext2D | null = null; //离屏画布上下文
let maskCanvas: OffscreenCanvas | null = null; //蒙版实例
let maskCtx: OffscreenCanvasRenderingContext2D | null = null; //蒙版上下文
let mappingCanvas: OffscreenCanvas | null = null; // 承载 缩放对齐后的最终遮罩  最终画布
let mappingCtx: OffscreenCanvasRenderingContext2D | null = null;
let lastCanvasSize = { width: 0, height: 0 };

/**
 * 初始化 TensorFlow 后端
 * 优先使用 WebGPU，不支持则降级到 WebGL
 */
async function initBackend() {
  // 优先尝试 WebGPU
  if ("gpu" in navigator) {
    try {
      await tf.setBackend("webgpu");
      await tf.ready();
      currentBackend = "webgpu";
      console.log("[Worker] ✓ Using WebGPU backend (faster)");
      return;
    } catch (e) {
      console.warn("[Worker] WebGPU init failed, falling back to WebGL:", e);
    }
  }

  // 降级到 WebGL
  await tf.setBackend("webgl");
  await tf.ready();
  currentBackend = "webgl";
  console.log("[Worker] Using WebGL backend (fallback)");
}

// 初始化模型
async function initModel() {
  if (model) return model;

  // 先初始化后端
  await initBackend();

  model = await bodySegmentation.createSegmenter(
    bodySegmentation.SupportedModels.MediaPipeSelfieSegmentation,
    {
      runtime: "tfjs", // tfjs 运行时，支持 Worker
      modelType: "landscape", // landscape 精度更高（比 general 好）
      // 【原 mediapipe 配置，保留对比】
      // runtime: "mediapipe",
      // solutionPath: "https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation",
    }
  );

  console.log(`[Worker] Model initialized with ${currentBackend} backend`);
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
  // 并发保护  防止同时多帧进入同一个woker 导致并发推理， 采用丢帧
  if (isProcessing) return null;
  isProcessing = true;

  try {
    // 初始化模型
    const segmenter = await initModel();

    // 【优化】复用 OffscreenCanvas，只在尺寸变化时重建
    // offScreenCanvas 承载原始帧  mapping 用来吧mask画到最终画布上
    const sizeChanged =
      lastCanvasSize.width !== config.width || lastCanvasSize.height !== config.height;
    if (!offscreenCanvas || sizeChanged) {
      offscreenCanvas = new OffscreenCanvas(config.width, config.height);
      offscreenCtx = offscreenCanvas.getContext("2d")!;
      mappingCanvas = new OffscreenCanvas(config.canvasWidth, config.canvasHeight);
      mappingCtx = mappingCanvas.getContext("2d")!;
      lastCanvasSize = { width: config.width, height: config.height };
    }
    // 将像素数据放入offScreenCanvas中  因为模型接受的是Canvas / Video / Image-like 输入，不能直接接受 ImageData。
    offscreenCtx!.putImageData(imageData, 0, 0);

    // 执行分割
    const segmentation = await segmenter.segmentPeople(offscreenCanvas as any, {
      flipHorizontal: false,
      internalResolution: "medium",
      segmentationThreshold: 0.5, //置信度阈值（筛掉低置信像素）。
      maxDetections: 1, //检测人数上限
    });

    if (!segmentation || segmentation.length === 0) {
      return null;
    }

    // 将分割结果转为二进制遮罩  也就是标准的ImageData
    const mask = await bodySegmentation.toBinaryMask(
      segmentation,
      { r: 255, g: 255, b: 255, a: 255 },
      { r: 0, g: 0, b: 0, a: 0 }
    );

    // 【优化】复用遮罩 canvas
    if (!maskCanvas || maskCanvas.width !== mask.width || maskCanvas.height !== mask.height) {
      maskCanvas = new OffscreenCanvas(mask.width, mask.height);
      maskCtx = maskCanvas.getContext("2d")!;
    }
    //将二进制遮罩(获取到的遮罩的imageData)绘制到遮罩canvas
    maskCtx!.putImageData(mask, 0, 0);

    //计算缩放和偏移 为了计算出把mask 拉到mappingCanvas 上时的缩放和偏移,保证遮罩和视频像素一一对应
    const scaledWidth = config.videoRenderWidth * config.dpr;
    const scaledHeight = config.videoRenderHeight * config.dpr;
    const offsetX = !config.isWidthSame ? (config.canvasWidth - scaledWidth) / 2 : 0;
    const offsetY = config.isWidthSame ? (config.canvasHeight - scaledHeight) / 2 : 0;

    mappingCtx!.clearRect(0, 0, config.canvasWidth, config.canvasHeight);
    //绘制到画布上
    mappingCtx!.drawImage(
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

    /**
     * drawImage() 不是绘制到 mappingCanvas 上了，为什么还要 getImageData() 再去处理？
     * 真正目的:让原始视频的每个像素透明 or 不透明 但透明处理必须操作 
     * -原视频的像素数组（resultData），而不是画布 画布（mappingCanvas）只是用来 放缩、居中对齐 mask 的中间工具
     * 因此要做的是:
     * 1.drawImage() → 把 mask 缩放/居中绘制好
     * 2.getImageData() → 拿到缩放后的 mask 像素（maskDataArray）
     * 对原视频的像素(resultData) 进行逐像素透明处理
     * ---------------
     * 当对mask进行缩放绘制到mappingCanvas上时, mask 会被缩放和移动,用来适应video区域，
     * 此时mappingCanvas上显示的mask 和mappingCanvas 上显示的mask和原始的maslk是不同的尺寸和位置
     * ------
     * 那么 drawImage 会把 mask缩放,这只是画面上显示效果的变化，但数据本身在mappingCanvas上已经变了
     * 如果直接操作原始mask 无法对应视频上的每个像素位置
     * eg: 原始 mask (128,72) 的值在原 mask 中是一个点,显示在 mappingCanvas 上后，可能对应视频画布 (640,360) 的像素
     * 
     * 
     * 简单说就是：原 mask 只是模型输出，需要经过缩放/letterbox后才能跟视频画布对齐，你要在这个对齐后的 canvas 上读取像素数据，才能做下一步透明度处理
     */
    //读取对齐后的像素掩码
    const scaledMaskData = mappingCtx!.getImageData(0, 0, config.canvasWidth, config.canvasHeight);

    // 处理原始图像数据
    const resultData = new Uint8ClampedArray(imageData.data);  //拷贝一份
    const maskDataArray = scaledMaskData.data;  //拿到已经“缩放 + 居中对齐”后的 mask 像素数组
    const pixelCount = resultData.length / 4; //任意图像像素存储为 RGBA 4 个字节 所以像素数 = 字节数 / 4

    // 【描边范围】阈值越大，人物区域越大（原 100,现 160)
    const personThreshold = 160;
    for (let i = 0; i < pixelCount; i++) {
      const pixelIndex = i * 4;
      if (maskDataArray[pixelIndex] < personThreshold) { //判断到底是否是人
        resultData[pixelIndex + 3] = 0; //把原视频对应像素变透明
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
