import { Ref, ref, onMounted, onUnmounted } from "vue";
import BarrageRenderer, { FrameRenderHook } from "../../lib/index.ts";
import { VideoItem } from "./videoChange";
import _ from "lodash";

/**
 * 基于 TensorFlow.js 的人像防遮挡功能（Web Worker 版）
 * 核心优化：分割计算在独立线程执行，完全不阻塞主线程渲染
 */
export default function useTensorflowUnobstructed(
  video: Ref<HTMLVideoElement>,
  currentVideoItem: Ref<VideoItem | undefined>,
  barrageRenderer: Ref<BarrageRenderer>
) {
  let resizeObserver: ResizeObserver | null = null;
  let worker: Worker | null = null;
  let workerReady = false;

  // 后台处理状态
  let backgroundProcessor = {
    isProcessing: false,
    cachedMask: null as ImageData | null,
    maskVersion: 0,
    timer: null as number | null,
    baseInterval: 20, // 基础间隔(ms)，WebGPU 下可以更小
  };

  let lastAppliedMaskVersion = -1;
  let lastProcessedTime = -1; // 跳过重复帧

  // 【动态间隔】根据播放速率调整处理频率
  const getDynamicInterval = () => {
    if (!video.value) return backgroundProcessor.baseInterval;
    const playbackRate = video.value.playbackRate || 1;
    // 倍速越快，间隔越短，最小 30ms
    return Math.max(20, Math.floor(backgroundProcessor.baseInterval / playbackRate));
  };

  // 创建 canvas
  const grabCanvas = document.createElement("canvas");
  const grabCtx = grabCanvas.getContext("2d", {
    willReadFrequently: true,
  }) as CanvasRenderingContext2D;

  const isOpenPortraitUnobstructed = ref(true);

  // 初始化 Worker
  const initWorker = () => {
    if (worker) return;

    worker = new Worker(new URL("./segmentation.worker.ts", import.meta.url), { type: "module" });

    worker.onmessage = (e: MessageEvent) => {
      const { type, mask } = e.data;

      if (type === "ready") {
        workerReady = true;
        console.log("Segmentation worker ready");
      } else if (type === "result") {
        backgroundProcessor.isProcessing = false;
        if (mask) {
          backgroundProcessor.cachedMask = mask;
          backgroundProcessor.maskVersion++;
        }
      }
    };

    worker.onerror = (error) => {
      console.error("Worker error:", error);
      backgroundProcessor.isProcessing = false;
    };

    // 初始化模型
    worker.postMessage({ type: "init" });
  };

  // 请求分割（发送到 Worker）
  const requestSegmentation = () => {
    if (!worker || !workerReady || backgroundProcessor.isProcessing || !video.value) return;
    if (!currentVideoItem.value?.isUnobstructed || !isOpenPortraitUnobstructed.value) return;
    if (video.value.readyState < 2) return;

    // 跳过同一时间点的帧（视频暂停或卡顿时避免重复处理）
    const currentTime = video.value.currentTime;
    if (currentTime === lastProcessedTime) return;
    lastProcessedTime = currentTime;

    backgroundProcessor.isProcessing = true;

    const { videoRenderWidth, videoRenderHeight, isWidthSame } = videoRenderSize(
      video.value.clientWidth,
      video.value.clientHeight,
      video.value.videoWidth / video.value.videoHeight
    );

    // 绘制当前帧到 canvas
    grabCtx.drawImage(
      video.value,
      !isWidthSame ? (grabCanvas.width / barrageRenderer.value.dpr - videoRenderWidth) / 2 : 0,
      isWidthSame ? (grabCanvas.height / barrageRenderer.value.dpr - videoRenderHeight) / 2 : 0,
      videoRenderWidth,
      videoRenderHeight
    );

    // 获取图像数据
    const imageData = grabCtx.getImageData(0, 0, grabCanvas.width, grabCanvas.height);

    // 发送到 Worker 处理（使用 Transferable 避免拷贝）
    worker.postMessage(
      {
        type: "segment",
        imageData: imageData,
        config: {
          width: grabCanvas.width,
          height: grabCanvas.height,
          videoRenderWidth,
          videoRenderHeight,
          isWidthSame,
          dpr: barrageRenderer.value.dpr,
          canvasWidth: grabCanvas.width,
          canvasHeight: grabCanvas.height,
        },
      },
      [imageData.data.buffer] // Transferable，零拷贝传输
    );
  };

  // 启动后台处理（使用动态间隔）
  const startBackgroundProcessing = () => {
    if (backgroundProcessor.timer) return;
    initWorker();

    // 使用 setTimeout 递归调度，每次重新计算间隔
    const scheduleNext = () => {
      backgroundProcessor.timer = window.setTimeout(() => {
        requestSegmentation();
        if (backgroundProcessor.timer !== null) {
          scheduleNext(); // 继续调度
        }
      }, getDynamicInterval());
    };
    scheduleNext();
  };

  // 停止后台处理
  const stopBackgroundProcessing = () => {
    if (backgroundProcessor.timer) {
      clearTimeout(backgroundProcessor.timer); // 改为 clearTimeout
      backgroundProcessor.timer = null;
    }
  };

  onMounted(() => {
    const container = document.getElementById("container");
    if (container) {
      resizeObserver = new ResizeObserver(
        _.throttle(() => {
          if (!video.value) return;
          grabCanvas.width = video.value.clientWidth;
          grabCanvas.height = video.value.clientHeight;
          barrageRenderer.value.handleHighDprVague(grabCanvas, grabCtx);
          backgroundProcessor.cachedMask = null;
        }, 100)
      );
      resizeObserver.observe(container);
    }

    // 预初始化 Worker
    initWorker();
  });

  onUnmounted(() => {
    stopBackgroundProcessing();
    if (worker) {
      worker.terminate();
      worker = null;
    }
    if (resizeObserver) {
      resizeObserver.disconnect();
      resizeObserver = null;
    }
    backgroundProcessor.cachedMask = null;
  });

  // 渲染帧回调 - 完全同步，无阻塞
  const beforeFrameRender: FrameRenderHook = ({ br }) => {
    if (currentVideoItem.value?.isUnobstructed && isOpenPortraitUnobstructed.value) {
      if (!backgroundProcessor.timer) {
        startBackgroundProcessing();
      }
      if (
        backgroundProcessor.cachedMask &&
        lastAppliedMaskVersion !== backgroundProcessor.maskVersion
      ) {
        br.setMask(backgroundProcessor.cachedMask);
        lastAppliedMaskVersion = backgroundProcessor.maskVersion;
      }
    } else {
      stopBackgroundProcessing();
      if (lastAppliedMaskVersion !== -1) {
        br.setMask();
        lastAppliedMaskVersion = -1;
      }
    }
  };

  return {
    beforeFrameRender,
    isOpenPortraitUnobstructed,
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
