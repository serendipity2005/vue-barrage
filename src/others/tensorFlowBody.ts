import { Ref, ref, onMounted, onUnmounted } from "vue";
import BarrageRenderer, { FrameRenderHook } from "../../lib/index.ts";
import { VideoItem } from "./videoChange";
import _ from "lodash";
import * as bodySegmentation from "@tensorflow-models/body-segmentation";
import "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-webgl";
import "@mediapipe/selfie_segmentation";

export default function useTensorFlowBody(
  video: Ref<HTMLVideoElement>,
  currentVideoItem: Ref<VideoItem | undefined>,
  barrageRenderer: Ref<BarrageRenderer>
) {
  // 模型实例
  let modelInstance: bodySegmentation.BodySegmenter | null = null;
  let modelCreationPromise: Promise<bodySegmentation.BodySegmenter> | null = null;
  let resizeObserver: ResizeObserver | null = null;

  // 极简化的后台处理系统
  let backgroundProcessor = {
    isProcessing: false,
    lastProcessTime: 0,
    processingInterval: 200, // 降低到5fps处理
    cachedMask: null as ImageData | null,
    maskVersion: 0,
    timer: null as number | null,
  };

  // 渲染状态
  let renderState = {
    lastAppliedMaskVersion: -1,
    frameCount: 0,
    lastFPSTime: performance.now(),
  };

  // Canvas复用
  let segmentationCanvas: HTMLCanvasElement | null = null;
  let segmentationCtx: CanvasRenderingContext2D | null = null;
  let lastVideoSize = { width: 0, height: 0 };

  const grabCanvas = document.createElement("canvas");
  const grabCtx = grabCanvas.getContext("2d", {
    willReadFrequently: true,
  }) as CanvasRenderingContext2D;

  const isOpenPortraitUnobstructed = ref(true);

  // 使用定时器而不是每帧处理
  const startBackgroundProcessing = () => {
    if (backgroundProcessor.timer) return;
    
    backgroundProcessor.timer = window.setInterval(async () => {
      if (!video.value || backgroundProcessor.isProcessing || 
          !currentVideoItem.value?.isUnobstructed || 
          !isOpenPortraitUnobstructed.value) {
        return;
      }

      backgroundProcessor.isProcessing = true;

      try {
        // 使用更低分辨率进行处理
        const model = await getOrCreateModel();
        
        // 极简分割参数
        const segmentation = await model.segmentPeople(video.value, {
          flipHorizontal: false,
          internalResolution: "low", // 保持最低分辨率
          segmentationThreshold: 0.7, // 提高阈值，减少计算量
          maxDetections: 1,
        });

        if (segmentation && segmentation.length > 0) {
          // 直接生成简化遮罩
          const simpleMask = await generateSimpleMask(segmentation);
          if (simpleMask) {
            backgroundProcessor.cachedMask = simpleMask;
            backgroundProcessor.maskVersion++;
          }
        }
      } catch (error) {
        console.error("Background processing error:", error);
      } finally {
        backgroundProcessor.isProcessing = false;
      }
    }, backgroundProcessor.processingInterval);
  };

  const stopBackgroundProcessing = () => {
    if (backgroundProcessor.timer) {
      clearInterval(backgroundProcessor.timer);
      backgroundProcessor.timer = null;
    }
  };

  // 极简遮罩生成 - 避免复杂的Canvas操作
  const generateSimpleMask = async (segmentation: any): Promise<ImageData | null> => {
    try {
      if (!video.value) return null;

      // 获取视频尺寸信息
      const { videoRenderWidth, videoRenderHeight, isWidthSame } = videoRenderSize(
        video.value.clientWidth,
        video.value.clientHeight,
        video.value.videoWidth / video.value.videoHeight
      );

      // 只在需要时绘制视频帧
      grabCtx.drawImage(
        video.value,
        !isWidthSame ? (grabCanvas.width / barrageRenderer.value.dpr - videoRenderWidth) / 2 : 0,
        isWidthSame ? (grabCanvas.height / barrageRenderer.value.dpr - videoRenderHeight) / 2 : 0,
        videoRenderWidth,
        videoRenderHeight
      );

      // 获取当前帧数据
      const imageData = grabCtx.getImageData(0, 0, grabCanvas.width, grabCanvas.height);
      const resultData = new Uint8ClampedArray(imageData.data);

      // 生成二进制遮罩
      const mask = await bodySegmentation.toBinaryMask(
        segmentation,
        { r: 255, g: 255, b: 255, a: 255 }, // 人物区域白色
        { r: 0, g: 0, b: 0, a: 0 } // 背景区域黑色
      );

      // 创建临时canvas用于遮罩缩放
      const tempCanvas = document.createElement("canvas");
      const tempCtx = tempCanvas.getContext("2d")!;
      tempCanvas.width = grabCanvas.width;
      tempCanvas.height = grabCanvas.height;

      // 绘制原始遮罩
      const maskCanvas = document.createElement("canvas");
      const maskCtx = maskCanvas.getContext("2d")!;
      maskCanvas.width = mask.width;
      maskCanvas.height = mask.height;
      maskCtx.putImageData(mask, 0, 0);

      // 计算缩放参数
      const dpr = barrageRenderer.value.dpr;
      const scaledWidth = videoRenderWidth * dpr;
      const scaledHeight = videoRenderHeight * dpr;
      const offsetX = !isWidthSame ? (grabCanvas.width - scaledWidth) / 2 : 0;
      const offsetY = isWidthSame ? (grabCanvas.height - scaledHeight) / 2 : 0;

      // 缩放遮罩
      tempCtx.drawImage(
        maskCanvas,
        0, 0, maskCanvas.width, maskCanvas.height,
        offsetX, offsetY, scaledWidth, scaledHeight
      );

      // 获取缩放后的遮罩数据
      const scaledMask = tempCtx.getImageData(0, 0, grabCanvas.width, grabCanvas.height);
      const maskData = scaledMask.data;

      // 简化的像素处理 - 只处理Alpha通道
      const pixelCount = resultData.length / 4;
      for (let i = 0; i < pixelCount; i++) {
        const pixelIndex = i * 4;
        // 简化判断逻辑：只看红色通道
        if (maskData[pixelIndex] > 128) { // 背景区域（白色）
          resultData[pixelIndex + 3] = resultData[pixelIndex + 3]; // 保持原透明度
        } else { // 人物区域（黑色）
          resultData[pixelIndex + 3] = 0; // 设为透明
        }
      }

      return new ImageData(resultData, imageData.width, imageData.height);
    } catch (error) {
      console.error("Generate simple mask error:", error);
      return null;
    }
  };

  // 创建或复用canvas
  const getOrCreateSegmentationCanvas = (width: number, height: number) => {
    if (!segmentationCanvas || lastVideoSize.width !== width || lastVideoSize.height !== height) {
      segmentationCanvas = document.createElement("canvas");
      segmentationCanvas.width = width;
      segmentationCanvas.height = height;
      segmentationCtx = segmentationCanvas.getContext("2d", {
        willReadFrequently: true,
        alpha: true,
      })!;

      lastVideoSize = { width, height };
    }
    return { canvas: segmentationCanvas, ctx: segmentationCtx };
  };

  // 模型管理
  const getOrCreateModel = async (): Promise<bodySegmentation.BodySegmenter> => {
    if (modelInstance) return modelInstance;
    if (modelCreationPromise) return modelCreationPromise;

    modelCreationPromise = createModelInstance();
    modelInstance = await modelCreationPromise;
    modelCreationPromise = null;

    return modelInstance;
  };

  const createModelInstance = async (): Promise<bodySegmentation.BodySegmenter> => {
    try {
      console.log("Creating body segmentation model...");

      const model = await bodySegmentation.createSegmenter(
        bodySegmentation.SupportedModels.MediaPipeSelfieSegmentation,
        {
          runtime: "mediapipe",
          modelType: "general",
          solutionPath: "https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation",
        }
      );

      console.log("Model created successfully");
      return model;
    } catch (error) {
      console.error("Failed to create model:", error);
      throw error;
    }
  };

  // 清理资源
  const cleanupResources = () => {
    stopBackgroundProcessing();

    if (modelInstance) {
      try {
        modelInstance.dispose();
        console.log("Model disposed successfully");
      } catch (error) {
        console.warn("Error disposing model:", error);
      }
      modelInstance = null;
    }

    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }

    segmentationCanvas = null;
    segmentationCtx = null;
    modelCreationPromise = null;
    backgroundProcessor.cachedMask = null;
  };

  // 超轻量的渲染帧处理 - 完全无阻塞
  const beforeFrameRender: FrameRenderHook = ({ br }) => {
    renderState.frameCount++;

    // FPS统计（每秒更新一次）
    const now = performance.now();
    if (now - renderState.lastFPSTime >= 1000) {
      const fps = Math.round((renderState.frameCount * 1000) / (now - renderState.lastFPSTime));
      console.log(`Current FPS: ${fps}`);
      renderState.frameCount = 0;
      renderState.lastFPSTime = now;
    }

    if (currentVideoItem.value?.isUnobstructed && isOpenPortraitUnobstructed.value) {
      if (!video.value) return;

      // 启动后台处理
      if (!backgroundProcessor.timer) {
        startBackgroundProcessing();
      }

      // 只在有新遮罩时才应用
      if (backgroundProcessor.cachedMask && 
          renderState.lastAppliedMaskVersion !== backgroundProcessor.maskVersion) {
        br.setMask(backgroundProcessor.cachedMask);
        renderState.lastAppliedMaskVersion = backgroundProcessor.maskVersion;
      }
    } else {
      stopBackgroundProcessing();
      br.setMask(); // 清除遮罩
    }
  };

  // 生命周期
  onMounted(async () => {
    const container = document.getElementById("container");
    if (container) {
      resizeObserver = new ResizeObserver(
        _.throttle(() => {
          if (!video.value) return;
          grabCanvas.width = video.value.clientWidth;
          grabCanvas.height = video.value.clientHeight;
          barrageRenderer.value.handleHighDprVague(grabCanvas, grabCtx);
          
          // 清除缓存的遮罩，强制重新生成
          backgroundProcessor.cachedMask = null;
        }, 100)
      );
      resizeObserver.observe(container);
    }

    // 预加载模型
    try {
      await getOrCreateModel();
    } catch (error) {
      console.error("Failed to initialize model on mount:", error);
    }
  });

  onUnmounted(() => {
    cleanupResources();
  });

  return {
    beforeFrameRender, // 不使用任何throttle
    isOpenPortraitUnobstructed,
    reinitializeModel: async () => {
      console.log("Reinitializing model...");
      cleanupResources();
      try {
        await getOrCreateModel();
        console.log("Model reinitialized successfully");
      } catch (error) {
        console.error("Failed to reinitialize model:", error);
        throw error;
      }
    },
    getModelStatus: () => ({
      hasModel: !!modelInstance,
      isLoading: !!modelCreationPromise,
      isProcessing: backgroundProcessor.isProcessing,
      maskVersion: backgroundProcessor.maskVersion,
      processingInterval: backgroundProcessor.processingInterval,
    }),
  };
}

// 辅助函数
function videoRenderSize(videoWidth: number, videoHeight: number, videoRenderRatio: number) {
  let videoRenderWidth: number;
  let videoRenderHeight: number;
  let isWidthSame: boolean;

  if (videoWidth / videoHeight > videoRenderRatio) {
    videoRenderHeight = videoHeight;
    videoRenderWidth = videoRenderHeight * videoRenderRatio;
    isWidthSame = false;
  } else {
    videoRenderWidth = videoWidth;
    videoRenderHeight = videoRenderWidth / videoRenderRatio;
    isWidthSame = true;
  }

  return {
    videoRenderWidth,
    videoRenderHeight,
    isWidthSame,
  };
}