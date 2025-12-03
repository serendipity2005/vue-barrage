import { ref, Ref } from "vue";
import BarrageRenderer from "../../lib/index";
// 调整透明度

export default function useOpacity(barrageRenderer: Ref<BarrageRenderer | null>) {
  const opacity = ref(100);
  const opacitChange = () => {
    barrageRenderer.value?.setRenderConfig({
      opacity: opacity.value / 100,
    });
  };
  return { opacity, opacitChange };
}
