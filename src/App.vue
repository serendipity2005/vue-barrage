<!-- 基于弹幕库的上层应用 -->
<template>
  <div class="main">
    <div class="player">
      <!-- 播放器以及 Canvas -->
      <div id="container">
        <video
          ref="video"
          id="video"
          controls
          autoplay
          :src="videoSrc"
          @play="videoPlay"
          @pause="videoPause"
          :volume="0.05"
        />
      </div>
      <!-- 弹幕控制部分 -->
      <div class="barrage-container">
        <div class="controls">
          <!-- 弹幕开关 -->
          <el-switch class="barrage-switch" v-model="barrageOpen" @change="barrageOpenChange" />
          <!-- 弹幕渲染配置 -->
          <el-popover
            placement="top"
            :width="320"
            :show-arrow="false"
            :offset="10"
            popper-class="barrage-setting"
            trigger="hover"
          >
            <div class="barrage-setting-inner">
              <div class="setting-type">按类型屏蔽</div>
              <div class="barrage-render-list">
                <el-checkbox size="large" />
              </div>
              <div class="setting-type">智能云屏蔽</div>
              <el-slider :step="1" :min="1" :max="10" show-stops show-input size="small" />
              <el-button type="primary" size="small" style="margin-top: 10px"
                >添加屏蔽词
              </el-button>
              <div class="setting-type" style="margin-top: 10px">不透明度</div>
              <el-slider :min="0" :max="100" size="small" />
              <div class="setting-type">显示区域</div>
              <el-radio-group size="small" style="margin-top: 10px">
                <el-radio-button> </el-radio-button>
              </el-radio-group>
              <div class="setting-type" style="margin-top: 10px">弹幕速度（像素/每秒）</div>
              <el-radio-group size="small" style="margin-top: 10px">
                <el-radio-button> </el-radio-button>
              </el-radio-group>
              <div class="setting-type" style="margin-top: 10px">弹幕禁止重叠</div>
              <el-switch class="barrage-switch" />
              <div class="setting-type" style="margin-top: 10px">描边类型</div>
              <el-radio-group size="small" style="margin-top: 10px">
                <el-radio-button> </el-radio-button>
              </el-radio-group>
              <template>
                <div class="setting-type" style="margin-top: 10px">人像防挡</div>
                <el-switch class="barrage-switch" />
              </template>
            </div>
            <template #reference>
              <el-icon :size="25" style="cursor: pointer">
                <Setting />
              </el-icon>
            </template>
          </el-popover>
          <!-- 弹幕发送 -->
          <el-input placeholder="ヾ(*´▽‘*)ﾉ 发个弹幕呗 ！！" size="small" style="margin-left: 10px">
            <template #prepend>
              <el-popover
                placement="top"
                :width="250"
                :show-arrow="false"
                :offset="7"
                popper-class="barrage-setting"
                trigger="hover"
              >
                <div class="barrage-setting-inner">
                  <div class="setting-type">字号</div>
                  <el-radio-group size="small" class="mg-10">
                    <el-radio-button> </el-radio-button>
                  </el-radio-group>
                  <div class="setting-type">模式</div>
                  <el-radio-group size="small" class="mg-10">
                    <el-radio-button> </el-radio-button>
                  </el-radio-group>
                  <div class="setting-type">颜色</div>
                  <div class="colors mg-10">
                    <div :class="['color-item']"></div>
                  </div>
                </div>
                <template #reference>
                  <el-button class="flex-center">
                    <el-icon :size="20">
                      <HotWater />
                    </el-icon>
                  </el-button>
                </template>
              </el-popover>
            </template>
            <template #suffix>
              <el-popover
                placement="top"
                :width="365"
                :show-arrow="false"
                :offset="13"
                popper-class="barrage-setting"
                trigger="hover"
              >
                <div class="image-select">
                  <el-radio-group size="small" style="margin-bottom: 10px">
                    <el-radio-button> </el-radio-button>
                  </el-radio-group>
                  <el-scrollbar height="370px">
                    <img class="barrage-img" />
                  </el-scrollbar>
                </div>
                <template #reference>
                  <el-icon :size="20" style="cursor: pointer">
                    <PictureFilled />
                  </el-icon>
                </template>
              </el-popover>
            </template>
            <template #append>
              <el-button-group>
                <el-button>发送</el-button>
                <el-button>发祝福</el-button>
                <el-popover
                  placement="top"
                  :width="250"
                  :show-arrow="false"
                  :offset="7"
                  popper-class="barrage-setting"
                  trigger="hover"
                >
                  <div class="senior-barrage-config">
                    <div class="header">
                      <div class="title">高级弹幕配置</div>
                    </div>
                    <div class="content">
                      <div class="setting-type">起始点</div>
                      <div class="setting-items">
                        <div class="setting-item">
                          <div class="label">x</div>
                          <div class="right-setting">
                            <el-input-number :precision="1" :step="0.1" size="small" />
                          </div>
                        </div>
                        <div class="setting-item">
                          <div class="label">y</div>
                          <div class="right-setting">
                            <el-input-number :precision="1" :step="0.1" size="small" />
                          </div>
                        </div>
                        <div class="setting-item">
                          <div class="label">类型</div>
                          <div class="right-setting">
                            <el-radio-group>
                              <el-radio label="PERCENT">百分比</el-radio>
                              <el-radio label="PIXEL">像素</el-radio>
                            </el-radio-group>
                          </div>
                        </div>
                        <div class="setting-item">
                          <div class="label">x 轴偏移</div>
                          <div class="right-setting">
                            <el-input-number :step="1" size="small" />
                          </div>
                        </div>
                        <div class="setting-item">
                          <div class="label">y 轴偏移</div>
                          <div class="right-setting">
                            <el-input-number :step="1" size="small" />
                          </div>
                        </div>
                      </div>
                      <div class="setting-type">结束点</div>
                      <div class="setting-items">
                        <div class="setting-item">
                          <div class="label">x</div>
                          <div class="right-setting">
                            <el-input-number :precision="1" :step="0.1" size="small" />
                          </div>
                        </div>
                        <div class="setting-item">
                          <div class="label">y</div>
                          <div class="right-setting">
                            <el-input-number :precision="1" :step="0.1" size="small" />
                          </div>
                        </div>
                        <div class="setting-item">
                          <div class="label">类型</div>
                          <div class="right-setting">
                            <el-radio-group>
                              <el-radio label="PERCENT">百分比</el-radio>
                              <el-radio label="PIXEL">像素</el-radio>
                            </el-radio-group>
                          </div>
                        </div>
                        <div class="setting-item">
                          <div class="label">x 轴偏移</div>
                          <div class="right-setting">
                            <el-input-number :step="1" size="small" />
                          </div>
                        </div>
                        <div class="setting-item">
                          <div class="label">y 轴偏移</div>
                          <div class="right-setting">
                            <el-input-number :step="1" size="small" />
                          </div>
                        </div>
                      </div>
                      <div class="setting-type">生存时间（毫秒为单位）</div>
                      <div class="setting-items">
                        <el-input-number size="small" />
                      </div>
                      <div class="setting-type">延迟时间（毫秒为单位）</div>
                      <div class="setting-items">
                        <el-input-number size="small" />
                      </div>
                      <div class="setting-type">运动时长（毫秒为单位）</div>
                      <div class="setting-items">
                        <el-input-number size="small" />
                      </div>
                    </div>
                    <div class="footer">
                      <el-button type="primary">发送</el-button>
                    </div>
                  </div>
                  <template #reference>
                    <el-button>高级弹幕</el-button>
                  </template>
                </el-popover>
              </el-button-group>
            </template>
          </el-input>
          <!-- 视频切换 -->
          <el-select v-model="currentVideo" style="margin-left: 10px">
            <el-option v-for="item in videos" :label="item.name" :value="item.id" :key="item.id" />
          </el-select>
        </div>
      </div>
    </div>
    <!-- 屏蔽词相关 -->
    <el-drawer title="屏蔽词管理" :direction="'rtl'" modal-class="drawer-modal">
      <el-tag style="margin-right: 10px" closable :disable-transitions="false"> </el-tag>
      <el-input ref="InputRef" class="ml-1 w-20" size="small" />
      <el-button class="button-new-tag ml-1" size="small"> + New Word </el-button>
      <el-button size="small"> Clear All </el-button>
    </el-drawer>
  </div>
</template>

<script setup lang="ts">
import { onMounted, ref } from "vue";
import { imageGroups, barrageImages, generateBarrageData } from "./data";
import BarrageRenderer from "../lib";
import useRenderRegion from "./composables/renderRegion";
import useOpacity from "./composables/opacity";
import useAvoidOverlap from "./composables/avoidOverlap";
import { generateBarrageConfig } from "./data/index";
import useVideoChange from "./composables/videoChange";
import useBarrageOpen from "./composables/barrageOpen";
import useTensorflowUnobstructed from "./composables/tensorflowUnobstructed";
import usePortraitUnobstructed from "./composables/portraitUnobstructed";
import useTensorFlowBody from "./composables/success-plus";
const barrageRenderer = ref();
// 表情包
const imageGroupsRef = ref(imageGroups);
const video = ref(); // video 元素 videoref
// 显示区域
const { renderRegions, currentRenderRegions, renderRegionsChange } =
  useRenderRegion(barrageRenderer);

const { avoidOverlap, avoidOverlapChange } = useAvoidOverlap(barrageRenderer);
const { opacity } = useOpacity(barrageRenderer);
const { videos, currentVideo, currentVideoItem, videoSrc, changeNextVideo } = useVideoChange();
onMounted(() => {
  //  初始化渲染器
  barrageRenderer.value = new BarrageRenderer({
    container: "container",
    video: video.value,
    barrageImages,
    renderConfig: {
      heightReduce: 70,
      speed: 100,
      renderRegion: currentRenderRegions.value,
      fontWeight: "bold",
      opacity: opacity.value,
      avoidOverlap: avoidOverlap.value,
      // barrageFilter
      // priorBorderCustomRender
    },
    devConfig: {
      isRenderFPS: true,
      isRenderBarrageBorder: true,
      isLogKeyData: true,
    },
    // 钩子函数
    beforeFrameRender,
  });
  // 获取弹幕
  generateBarrageDataSet();
});
// const { beforeFrameRender, isOpenPortraitUnobstructed } = useTensorFlowBody(
//   video,
//   currentVideoItem,
//   barrageRenderer
// );

const { beforeFrameRender, isOpenPortraitUnobstructed } = useTensorflowUnobstructed(
  video,
  currentVideoItem,
  barrageRenderer
);
// 获取新的弹幕并set
const generateBarrageDataSet = () => {
  const barrages = generateBarrageData(currentVideo.value, {
    isFixed: true,
    isScroll: true,
    isSenior: true,
    isSpecial: true,

    fixedNum: 200,
    scrollNum: 1000,
    seniorNum: 0,
    specialNum: 100,
  });

  // !!!!! 关键  获取弹幕数据
  barrageRenderer.value?.setBarrages(barrages);
};
const videoPlay = () => {
  // 播放时执行弹幕的播放
  barrageRenderer.value.play();
};
const videoPause = () => {
  // 暂停时执行弹幕的暂停
  barrageRenderer.value.pause();
};
const { barrageOpen, barrageOpenChange } = useBarrageOpen(barrageRenderer);
</script>

<style scoped lang="less">
.main {
  height: 100vh;

  display: flex;
  justify-content: center;
  align-items: center;

  background-color: #374b6a;

  .player {
    width: calc(100vw - 60px);
    height: calc(100vh - 60px);

    display: flex;
    flex-direction: column;

    box-shadow: 0 0 8px rgba(0, 0, 0, 0.2);

    border-bottom-left-radius: 5px;
    border-bottom-right-radius: 5px;

    #container {
      flex: 1;
      max-height: calc(100vh - 60px - 46px);
      overflow: hidden;

      #video {
        width: 100%;
        height: 100%;
        background-color: #000;
      }
    }

    .barrage-container {
      height: 46px;

      display: flex;
      justify-content: center;
      align-items: center;

      background-color: white;

      border-bottom-left-radius: 5px;
      border-bottom-right-radius: 5px;

      .controls {
        height: 32px;

        display: flex;
        justify-content: center;
        align-items: center;

        .barrage-switch {
          margin-right: 10px;
        }
      }
    }
  }
}

.senior-barrage-config {
  .header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-bottom: 5px;
    .title {
      color: white;
    }
  }
  .content {
    .setting-type {
      color: coral;
    }
    .setting-items {
      margin: 5px 0;
      .setting-item {
        display: flex;
        justify-content: flex-start;
        align-items: center;
        margin-bottom: 5px;
        .label {
          color: white;
          width: 70px;
        }
        .right-setting {
          flex: 1;
        }
      }
    }
  }
  .footer {
    display: flex;
    justify-content: flex-end;
    margin-top: 10px;
    button {
      width: 100%;
    }
  }
}
</style>
<style lang="less">
.barrage-setting {
  background-color: hsla(0, 0%, 8%, 0.9) !important;
  border: none !important;
}

.setting-type {
  color: #fff;
  line-height: 16px;
}

.drawer-modal {
  background-color: rgba(0, 0, 0, 0) !important;
}

.flex-center {
  display: flex !important;
  justify-content: center !important;
  align-items: center !important;
}

.barrage-img {
  cursor: pointer;
  margin: 4px;

  &:hover {
    border: 1px solid white;
    box-sizing: border-box;
  }
}

.mg-10 {
  margin-top: 10px;
  margin-bottom: 10px;
}

.colors {
  display: grid;
  grid-template-rows: repeat(2, 1fr);
  grid-template-columns: repeat(7, 1fr);
  gap: 7px;

  .color-item {
    width: 20px;
    height: 20px;
    cursor: pointer;
  }

  .color-active {
    border: 1px solid white;
    box-sizing: border-box;
  }
}
</style>
