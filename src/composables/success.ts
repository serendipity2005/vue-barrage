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
  // 单例模型实例 - 避免重复创建导致的WASM冲突
  let modelInstance: bodySegmentation.BodySegmenter | null = null;
  let modelCreationPromise: Promise<bodySegmentation.BodySegmenter> | null = null;
  let resizeObserver: ResizeObserver | null = null;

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
          modelType: "landscape",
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

    modelCreationPromise = null;
  };

  // 创建一个 canvas 用于抓取 video 每一帧的数据
  const grabCanvas = document.createElement("canvas");
  const grabCtx = grabCanvas.getContext("2d", {
    willReadFrequently: true, // 告诉浏览器 我将频繁地从这个 canvas 中读取像素数据
  }) as CanvasRenderingContext2D;

  const isOpenPortraitUnobstructed = ref(true); // 默认打开人像防挡

  // 每一帧渲染前，计算出蒙版并设置进去 - 与原版逻辑保持一致
  const beforeFrameRender: FrameRenderHook = async ({ br }) => {
    // 只有当前视频开启了不遮挡功能时才执行 - 与原版条件判断一致
    if (currentVideoItem.value?.isUnobstructed && isOpenPortraitUnobstructed.value) {
      if (!video.value) return;

      try {
        // 计算视频在canvas中的渲染尺寸 - 与原版逻辑一致
        const { videoRenderWidth, videoRenderHeight, isWidthSame } = videoRenderSize(
          video.value.clientWidth,
          video.value.clientHeight,
          video.value.videoWidth / video.value.videoHeight
        );

        // 将当前视频帧绘制到离屏canvas 上 - 与原版逻辑一致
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

        // 获取单例模型实例
        const model = await getOrCreateModel();

        // 对当前视频帧进行人体分割
        const segmentation = await model.segmentPeople(video.value, {
          flipHorizontal: false,
          internalResolution: "medium", // 使用中等分辨率平衡性能和准确性
          segmentationThreshold: 0.7,
        });

        if (!segmentation || segmentation.length === 0) {
          console.warn("No segmentation results");
          br.setMask();
          return;
        }

        // 创建临时遮罩 canvas 用于处理人体分割结果
        const tempMaskCanvas = document.createElement("canvas");
        const tempMaskCtx = tempMaskCanvas.getContext("2d");
        if (!tempMaskCtx) {
          console.error("Failed to get temp mask canvas context");
          br.setMask();
          return;
        }

        // 设置临时canvas尺寸与视频实际尺寸一致
        tempMaskCanvas.width = video.value.videoWidth || video.value.clientWidth;
        tempMaskCanvas.height = video.value.videoHeight || video.value.clientHeight;

        // 绘制分割结果到临时遮罩 canvas
        const mask = await bodySegmentation.toBinaryMask(segmentation);
        await bodySegmentation.drawMask(
          tempMaskCanvas,
          video.value,
          mask,
          1, // opacity
          0, // maskBlurRadius
          false // flipHorizontal
        );

        // 获取这一帧的 ImageData整个像素数据 - 与原版逻辑一致
        const imageData = grabCtx.getImageData(0, 0, grabCanvas.width, grabCanvas.height);

        // 像素数量 - 与原版注释一致
        // imageData.data 是一个包含所有像素rgba 值的数组
        // 像素(R,G,B,A) 像素数就是length/4
        const pixelCount = imageData.data.length / 4;
        const imageDataArray = imageData.data;

        // 创建一个用于映射的临时canvas，尺寸与grabCanvas一致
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

        // 将临时遮罩按照DPR缩放后的比例和位置绘制到映射canvas上
        mappingCtx.drawImage(
          tempMaskCanvas,
          0,
          0,
          tempMaskCanvas.width,
          tempMaskCanvas.height, // 源区域
          scaledOffsetX,
          scaledOffsetY,
          scaledVideoRenderWidth,
          scaledVideoRenderHeight // 目标区域，使用DPR缩放后的尺寸
        );

        // 获取映射后的遮罩数据
        const maskImageData = mappingCtx.getImageData(
          0,
          0,
          mappingCanvas.width,
          mappingCanvas.height
        );
        const maskDataArray = maskImageData.data;

        // 修改 imageData，得到我们想要的蒙版 - 与原版逻辑一致
        // 根据人体分割结果修改透明度
        for (let i = 0; i < pixelCount; i++) {
          const pixelIndex = i * 4;
          // 如果该像素属于人物区域（在遮罩中为白色），将其设为透明
          if (maskDataArray[pixelIndex] < 128) {
            // R通道大于128认为是人物区域
            imageDataArray[pixelIndex + 3] = 0; // 设置透明度为0，让弹幕不在人物区域显示
          }
          // 其他区域保持原始透明度，允许弹幕正常显示
        }

        // 应用遮罩到弹幕渲染器 - 与原版逻辑一致
        br.setMask(imageData);
      } catch (error) {
        console.error("人体分割出错:", error);

        // 出错时清除遮罩 - 与原版逻辑一致
        br.setMask();

        // 如果是 WASM 模块相关错误，重置模型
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

          // 延迟重新创建模型
          setTimeout(async () => {
            try {
              await getOrCreateModel();
              console.log("Model recreated after error");
            } catch (recreateError) {
              console.error("Failed to recreate model:", recreateError);
            }
          }, 1000);
        }
      }
    } else {
      // 与原版逻辑一致：不需要遮罩时清除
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
    // 蒙版数据在真实的业务场景中应该是后端传递给前端。
    // 对于特定的视频（有纯色背景），前端也能进行蒙版的计算，
    // 不过出于性能的考虑，这里加上了节流函数，防止执行的太过频繁，否则弹幕的绘制帧率会过低，
    // 如果你的电脑性能好的话，可以将 time 缩小或者直接去掉节流函数，这样可以获得更加实时的蒙版数据。
    beforeFrameRender: _.throttle(beforeFrameRender, 10), // 与原版节流时间保持一致
    isOpenPortraitUnobstructed,
    reinitializeModel, // 额外提供的重新初始化方法
    // 暴露模型状态，便于调试
    getModelStatus: () => ({
      hasModel: !!modelInstance,
      isLoading: !!modelCreationPromise,
    }),
  };
}

/**
 * 获取 video 播放视频时，实际播放内容占据的宽高
 * @param videoWidth video 元素的宽
 * @param videoHeight video 元素的高
 * @param videoRenderRatio 播放视频宽高比
 */
function videoRenderSize(videoWidth: number, videoHeight: number, videoRenderRatio: number) {
  let videoRenderWidth: number;
  let videoRenderHeight: number;
  let isWidthSame: boolean;

  if (videoWidth / videoHeight > videoRenderRatio) {
    // 视频渲染高度与 video 一致
    videoRenderHeight = videoHeight;
    videoRenderWidth = videoRenderHeight * videoRenderRatio;
    isWidthSame = false;
  } else {
    // 视频渲染宽度与 video 一致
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
