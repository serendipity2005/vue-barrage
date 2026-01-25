// 修复Web Worker - 处理纯数据
interface WorkerMessage {
  type: "init" | "updateMask" | "applyMask";
  data?: {
    // 更新遮罩 - 使用纯数据
    maskData?: Uint8ClampedArray;
    maskWidth?: number;
    maskHeight?: number;
    videoWidth?: number;
    videoHeight?: number;
    canvasWidth?: number;
    canvasHeight?: number;
    dpr?: number;
    videoRenderWidth?: number;
    videoRenderHeight?: number;
    isWidthSame?: boolean;

    // 应用遮罩
    imageData?: ImageData;
  };
}

interface WorkerResponse {
  type: "ready" | "maskReady" | "frameProcessed" | "error";
  data?: {
    processedImageData?: ArrayBuffer;
    maskHash?: string;
    error?: string;
  };
}

// 缓存的遮罩数据
let cachedMaskData: Uint8ClampedArray | null = null;
let cachedMaskWidth = 0;
let cachedMaskHeight = 0;
let lastMaskHash = "";

// 生成遮罩Hash
const generateMaskHash = (data: Uint8ClampedArray): string => {
  const samplePoints = 32;
  const step = Math.floor(data.length / samplePoints);
  let hash = 0;

  for (let i = 0; i < data.length; i += step) {
    hash = ((hash << 5) - hash + data[i]) & 0xffffffff;
  }

  return hash.toString(16);
};

// 在Worker中处理遮罩数据
const generateProcessedMask = async (
  maskData: Uint8ClampedArray | null,
  maskWidth: number,
  maskHeight: number,
  videoWidth: number,
  videoHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  dpr: number,
  videoRenderWidth: number,
  videoRenderHeight: number,
  isWidthSame: boolean
) => {
  // 如果没有遮罩数据，清空缓存
  if (!maskData || maskWidth === 0 || maskHeight === 0) {
    cachedMaskData = null;
    cachedMaskWidth = 0;
    cachedMaskHeight = 0;
    lastMaskHash = "";
    return { maskHash: "", changed: true };
  }

  // 创建离屏Canvas处理遮罩
  const offscreenCanvas = new OffscreenCanvas(maskWidth, maskHeight);
  const offscreenCtx = offscreenCanvas.getContext("2d")!;

  // 创建ImageData
  const maskImageData = new ImageData(maskData, maskWidth, maskHeight);
  offscreenCtx.putImageData(maskImageData, 0, 0);

  // 创建映射Canvas
  const mappingCanvas = new OffscreenCanvas(canvasWidth, canvasHeight);
  const mappingCtx = mappingCanvas.getContext("2d")!;

  // 计算缩放和偏移
  const scaledVideoRenderWidth = videoRenderWidth * dpr;
  const scaledVideoRenderHeight = videoRenderHeight * dpr;
  const scaledOffsetX = !isWidthSame ? (canvasWidth - scaledVideoRenderWidth) / 2 : 0;
  const scaledOffsetY = isWidthSame ? (canvasHeight - scaledVideoRenderHeight) / 2 : 0;

  // 绘制缩放后的遮罩
  mappingCtx.drawImage(
    offscreenCanvas,
    0,
    0,
    maskWidth,
    maskHeight,
    scaledOffsetX,
    scaledOffsetY,
    scaledVideoRenderWidth,
    scaledVideoRenderHeight
  );

  // 获取最终遮罩数据
  const finalMaskData = mappingCtx.getImageData(0, 0, canvasWidth, canvasHeight);

  // 生成hash检查是否变化
  const maskHash = generateMaskHash(finalMaskData.data);

  if (maskHash !== lastMaskHash) {
    cachedMaskData = new Uint8ClampedArray(finalMaskData.data);
    cachedMaskWidth = canvasWidth;
    cachedMaskHeight = canvasHeight;
    lastMaskHash = maskHash;

    return { maskHash, changed: true };
  }

  return { maskHash, changed: false };
};

// 超快速像素处理 - 只做透明度设置
const applyMaskToFrame = (imageData: ImageData): Uint8ClampedArray => {
  if (
    !cachedMaskData ||
    imageData.width !== cachedMaskWidth ||
    imageData.height !== cachedMaskHeight
  ) {
    return new Uint8ClampedArray(imageData.data);
  }

  const imageDataArray = new Uint8ClampedArray(imageData.data);
  const pixelCount = imageData.data.length / 4;

  // 极简处理 - 直接设置透明度
  for (let i = 0; i < pixelCount; i++) {
    const pixelIndex = i << 2;
    const maskValue = cachedMaskData[pixelIndex]; // 只检查R通道

    if (maskValue < 128) {
      imageDataArray[pixelIndex + 3] = 0; // 设为透明
    }
  }

  return imageDataArray;
};

// 监听主线程消息
self.onmessage = function (e: MessageEvent<WorkerMessage>) {
  const { type, data } = e.data;

  try {
    switch (type) {
      case "init":
        self.postMessage({ type: "ready" } as WorkerResponse);
        break;

      case "updateMask":
        if (!data) return;

        const {
          maskData,
          maskWidth,
          maskHeight,
          videoWidth,
          videoHeight,
          canvasWidth,
          canvasHeight,
          dpr,
          videoRenderWidth,
          videoRenderHeight,
          isWidthSame,
        } = data;

        if (
          videoWidth &&
          videoHeight &&
          canvasWidth &&
          canvasHeight &&
          dpr &&
          videoRenderWidth &&
          videoRenderHeight &&
          isWidthSame !== undefined
        ) {
          generateProcessedMask(
            maskData || null,
            maskWidth || 0,
            maskHeight || 0,
            videoWidth,
            videoHeight,
            canvasWidth,
            canvasHeight,
            dpr,
            videoRenderWidth,
            videoRenderHeight,
            isWidthSame
          ).then((result) => {
            self.postMessage({
              type: "maskReady",
              data: { maskHash: result.maskHash },
            } as WorkerResponse);
          });
        }
        break;

      case "applyMask":
        if (!data?.imageData) return;

        const processedData = applyMaskToFrame(data.imageData);

        self.postMessage(
          {
            type: "frameProcessed",
            data: {
              processedImageData: processedData.buffer,
            },
          } as WorkerResponse,
          [processedData.buffer]
        );
        break;

      default:
        console.warn("Unknown message type:", type);
    }
  } catch (error) {
    console.error("Worker error:", error);
    self.postMessage({
      type: "error",
      data: { error: error.message },
    } as WorkerResponse);
  }
};
