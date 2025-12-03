// 测试WebWorker是否正常工作
export const testWorker = () => {
  console.log("Testing WebWorker...");

  try {
    const worker = new Worker(new URL("./bodySegmentation.worker.ts", import.meta.url));

    worker.onmessage = (event) => {
      console.log("Worker message received:", event.data);
    };

    worker.onerror = (error) => {
      console.error("Worker error:", error);
    };

    // 发送初始化消息
    worker.postMessage({ type: "INIT_MODEL", id: "test" });

    console.log("Worker created successfully");
    return true;
  } catch (error) {
    console.error("Failed to create worker:", error);
    return false;
  }
};
