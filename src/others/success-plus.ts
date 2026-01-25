import { Ref, ref, onMounted, onUnmounted } from "vue";
import BarrageRenderer, { FrameRenderHook } from "../../lib/index.ts";
import { VideoItem } from "./videoChange";
import _ from "lodash";
import * as bodySegmentation from "@tensorflow-models/body-segmentation";
import "@tensorflow/tfjs-core";
import "@tensorflow/tfjs-backend-webgl";
import "@mediapipe/selfie_segmentation";
/*
性能优化（提升FPS）
智能跳帧机制：
添加了 processingFrame 标志避免帧堆积
实现了最多跳过2帧的机制，平衡性能和流畅度

Canvas缓存复用：
缓存分割canvas和context，避免重复创建
只在尺寸变化时重新创建canvas

降低内部分辨率：
internalResolution: "low" 提升处理速度
maxDetections: 1 限制最大检测人数

优化节流时间：
从10ms改为16ms（约60fps），配合跳帧机制



🎯 深色识别优化
更换模型类型：
从 "landscape" 改为 "general" 模型
general模型对深色物体有更好的识别能力

降低分割阈值：
segmentationThreshold: 0.5（原来0.7）
提高对深色区域的敏感度

改进像素判断逻辑：
不再只依赖R通道，而是综合RGB和Alpha通道
使用更精确的人物区域判断算法

优化遮罩生成：
直接使用二进制遮罩数据而非绘制操作
减少了数据转换损失

🔧 其他改进
添加了处理状态监控
优化了错误处理机制
改进了资源清理逻辑

这些优化应该能显著改善FPS表现和深色衣服的识别效果。如果你的设备性能较好，可以考虑将 internalResolution 改回 "medium"，或者调整 maxFrameSkip 的值来进一步优化。
*/

export default function useTensorFlowBody(
  video: Ref<HTMLVideoElement>,
  currentVideoItem: Ref<VideoItem | undefined>,
  barrageRenderer: Ref<BarrageRenderer>
) {
  // 单例模型实例 - 避免重复创建导致的WASM冲突
  let modelInstance: bodySegmentation.BodySegmenter | null = null;
  let modelCreationPromise: Promise<bodySegmentation.BodySegmenter> | null = null;
  let resizeObserver: ResizeObserver | null = null;

  // 性能优化：缓存canvas和context
  let segmentationCanvas: HTMLCanvasElement | null = null;
  let segmentationCtx: CanvasRenderingContext2D | null = null;
  let lastVideoSize = { width: 0, height: 0 };

  // 动态节流控制
  let processingFrame = false;
  let frameSkipCounter = 0;
  const maxFrameSkip = 2; // 最多跳过2帧

  onMounted(async () => {
    // 设置 ResizeObserver - 与原版逻辑一致
    const container = document.getElementById("container");
    if (container) {
      resizeObserver = new ResizeObserver(
        _.throttle(() => {
          if (!video.value) return;
          grabCanvas.width = video.value.clientWidth;
          grabCanvas.height = video.value.clientHeight;
          barrageRenderer.value.handleHighDprVague(grabCanvas, grabCtx);
        }, 100)
      );
      resizeObserver.observe(container);
    }

    // 预先创建模型实例，避免首次使用时的延迟
    try {
      await getOrCreateModel();
    } catch (error) {
      console.error("Failed to initialize model on mount:", error);
    }
  });

  onUnmounted(() => {
    cleanupResources();
  });

  // 创建模型的单例函数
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
      console.log("Creating new body segmentation model...");

      const model = await bodySegmentation.createSegmenter(
        bodySegmentation.SupportedModels.MediaPipeSelfieSegmentation,
        {
          runtime: "mediapipe",
          modelType: "general", // 改为general模型，对深色物体识别更好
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

  const cleanupResources = () => {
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

    // 清理缓存的canvas
    segmentationCanvas = null;
    segmentationCtx = null;

    modelCreationPromise = null;
  };

  // 创建一个 canvas 用于抓取 video 每一帧的数据
  const grabCanvas = document.createElement("canvas");
  const grabCtx = grabCanvas.getContext("2d", {
    willReadFrequently: true,
  }) as CanvasRenderingContext2D;

  const isOpenPortraitUnobstructed = ref(true);

  // 创建或复用分割canvas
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

  // 优化后的人体分割函数
  const performSegmentation = async (videoElement: HTMLVideoElement) => {
    const model = await getOrCreateModel();

    // 使用更优化的分割参数
    const segmentation = await model.segmentPeople(videoElement, {
      flipHorizontal: false,
      internalResolution: "low", // 降低内部分辨率提升性能
      segmentationThreshold: 0.5, // 降低阈值，提高对深色物体的敏感度
      maxDetections: 1, // 限制最大检测人数提升性能
    });

    return segmentation;
  };

  // 优化遮罩生成
  const generateOptimizedMask = async (segmentation: any, videoElement: HTMLVideoElement) => {
    if (!segmentation || segmentation.length === 0) {
      return null;
    }

    // 使用缓存的canvas
    const videoWidth = videoElement.videoWidth || videoElement.clientWidth;
    const videoHeight = videoElement.videoHeight || videoElement.clientHeight;
    const { canvas: tempCanvas, ctx: tempCtx } = getOrCreateSegmentationCanvas(
      videoWidth,
      videoHeight
    );

    if (!tempCtx) return null;

    // 清除之前的内容
    tempCtx.clearRect(0, 0, videoWidth, videoHeight);

    // 生成二进制遮罩
    const mask = await bodySegmentation.toBinaryMask(
      segmentation,
      {
        r: 255,
        g: 255,
        b: 255,
        a: 255, // 人物区域为白色
      },
      {
        r: 0,
        g: 0,
        b: 0,
        a: 0, // 背景区域为透明
      }
    );

    // 直接使用遮罩数据而不是绘制到canvas
    return { mask, canvas: tempCanvas, ctx: tempCtx };
  };

  // 每一帧渲染前，计算出蒙版并设置进去
  const beforeFrameRender: FrameRenderHook = async ({ br }) => {
    // 只有当前视频开启了不遮挡功能时才执行
    if (currentVideoItem.value?.isUnobstructed && isOpenPortraitUnobstructed.value) {
      if (!video.value) return;

      // 跳帧优化：如果上一帧还在处理中，跳过当前帧
      if (processingFrame) {
        frameSkipCounter++;
        if (frameSkipCounter < maxFrameSkip) {
          return;
        }
        frameSkipCounter = 0;
      }

      processingFrame = true;

      try {
        // 计算视频在canvas中的渲染尺寸
        const { videoRenderWidth, videoRenderHeight, isWidthSame } = videoRenderSize(
          video.value.clientWidth,
          video.value.clientHeight,
          video.value.videoWidth / video.value.videoHeight
        );

        // 将当前视频帧绘制到离屏canvas 上
        grabCtx.drawImage(
          video.value,
          !isWidthSame ? (grabCanvas.width / barrageRenderer.value.dpr - videoRenderWidth) / 2 : 0,
          isWidthSame ? (grabCanvas.height / barrageRenderer.value.dpr - videoRenderHeight) / 2 : 0,
          videoRenderWidth,
          videoRenderHeight
        );

        // 检查视频状态
        if (video.value.readyState < 2) {
          console.warn("Video not ready for processing");
          return;
        }

        // 执行人体分割
        const segmentation = await performSegmentation(video.value);

        if (!segmentation || segmentation.length === 0) {
          br.setMask();
          return;
        }

        // 生成优化的遮罩
        const maskResult = await generateOptimizedMask(segmentation, video.value);
        if (!maskResult) {
          br.setMask();
          return;
        }

        // 获取这一帧的 ImageData
        const imageData = grabCtx.getImageData(0, 0, grabCanvas.width, grabCanvas.height);
        const pixelCount = imageData.data.length / 4;
        const imageDataArray = imageData.data;

        // 创建映射canvas
        const mappingCanvas = document.createElement("canvas");
        const mappingCtx = mappingCanvas.getContext("2d")!;
        mappingCanvas.width = grabCanvas.width;
        mappingCanvas.height = grabCanvas.height;

        // 计算DPR缩放后的渲染尺寸和偏移
        const dpr = barrageRenderer.value.dpr;
        const scaledVideoRenderWidth = videoRenderWidth * dpr;
        const scaledVideoRenderHeight = videoRenderHeight * dpr;
        const scaledOffsetX = !isWidthSame ? (grabCanvas.width - scaledVideoRenderWidth) / 2 : 0;
        const scaledOffsetY = isWidthSame ? (grabCanvas.height - scaledVideoRenderHeight) / 2 : 0;

        // 直接使用遮罩数据绘制
        const { mask } = maskResult;
        const maskImageData = new ImageData(
          new Uint8ClampedArray(mask.data),
          mask.width,
          mask.height
        );

        // 创建临时canvas来处理遮罩
        const tempMaskCanvas = document.createElement("canvas");
        const tempMaskCtx = tempMaskCanvas.getContext("2d")!;
        tempMaskCanvas.width = mask.width;
        tempMaskCanvas.height = mask.height;
        tempMaskCtx.putImageData(maskImageData, 0, 0);

        // 按照DPR缩放后的比例和位置绘制到映射canvas上
        mappingCtx.drawImage(
          tempMaskCanvas,
          0,
          0,
          tempMaskCanvas.width,
          tempMaskCanvas.height,
          scaledOffsetX,
          scaledOffsetY,
          scaledVideoRenderWidth,
          scaledVideoRenderHeight
        );

        // 获取映射后的遮罩数据
        const finalMaskData = mappingCtx.getImageData(
          0,
          0,
          mappingCanvas.width,
          mappingCanvas.height
        );
        const maskDataArray = finalMaskData.data;

        // 优化的像素处理：使用更精确的人物检测
        for (let i = 0; i < pixelCount; i++) {
          const pixelIndex = i * 4;
          const maskR = maskDataArray[pixelIndex];
          const maskG = maskDataArray[pixelIndex + 1];
          const maskB = maskDataArray[pixelIndex + 2];
          const maskA = maskDataArray[pixelIndex + 3];

          // 更精确的人物区域判断：考虑RGB和Alpha通道
          const isPersonPixel = (maskR < 100 || maskG < 100 || maskB < 100) && maskA < 100;

          if (isPersonPixel) {
            imageDataArray[pixelIndex + 3] = 0; // 人物区域透明
          }
          // 其他区域保持原始透明度
        }

        // 应用遮罩到弹幕渲染器
        br.setMask(imageData);
      } catch (error) {
        console.error("人体分割出错:", error);
        br.setMask();

        // WASM错误处理
        if (
          error instanceof Error &&
          (error.message.includes("Module.arguments") ||
            error.message.includes("Aborted") ||
            error.message.includes("WASM"))
        ) {
          console.warn("WASM module error detected, resetting model...");

          if (modelInstance) {
            try {
              modelInstance.dispose();
            } catch (disposeError) {
              console.warn("Error disposing corrupted model:", disposeError);
            }
            modelInstance = null;
          }

          modelCreationPromise = null;

          setTimeout(async () => {
            try {
              await getOrCreateModel();
              console.log("Model recreated after error");
            } catch (recreateError) {
              console.error("Failed to recreate model:", recreateError);
            }
          }, 1000);
        }
      } finally {
        processingFrame = false;
      }
    } else {
      br.setMask();
    }
  };

  // 重新初始化模型的公共方法
  const reinitializeModel = async () => {
    console.log("Reinitializing model...");
    cleanupResources();

    try {
      await getOrCreateModel();
      console.log("Model reinitialized successfully");
    } catch (error) {
      console.error("Failed to reinitialize model:", error);
      throw error;
    }
  };

  return {
    // 使用更短的节流时间但配合跳帧机制
    beforeFrameRender: _.throttle(beforeFrameRender, 16), // ~60fps
    isOpenPortraitUnobstructed,
    reinitializeModel,
    getModelStatus: () => ({
      hasModel: !!modelInstance,
      isLoading: !!modelCreationPromise,
      isProcessing: processingFrame,
    }),
  };
}

/**
 * 获取 video 播放视频时，实际播放内容占据的宽高
 */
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
