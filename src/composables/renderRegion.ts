import { Ref, ref } from "vue";
import BarrageRenderer from "../../lib";
// 渲染区域的方法
export default function useRenderRegion(barrageRender: Ref<BarrageRenderer | null>) {
  const renderRegions = ref([
    { label: "全屏", value: 1 },
    { label: "3/4", value: 0.75 },
    { label: "半瓶", value: 0.5 },
    { label: "1/4", value: 0.25 },
  ]);
  const currentRenderRegions = ref(renderRegions.value[0].value);
  const renderRegionsChange = () => {
    barrageRender.value?.setRenderConfig({
      renderRegion: currentRenderRegions.value,
    });
  };
  return {
    renderRegions,
    currentRenderRegions,
    renderRegionsChange,
  };
}
