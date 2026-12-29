# 下一句建议 · Forward Cue

两条提示线在第二行接上向右折角，表达「这一轮完成 → 下一句可编辑」。标记用于识别下一句建议插件，不是发送按钮，也不是 DSH 官方标志。

## 使用

- **DSH Discover / 默认**：[icon.svg](../icon.svg) 与[彩色母版](../icon-kit/next-prompt-forward-cue-color.svg) 内容相同，底色固定，可放在浅色或深色界面。Discover 索引嵌入发布提交里的同一份 SVG。
- **单色**：[黑](../icon-kit/next-prompt-forward-cue-black.svg)用于浅底，[白](../icon-kit/next-prompt-forward-cue-white.svg)用于深底；两者都不带底板。[Mono](../icon-kit/next-prompt-forward-cue-mono.svg)适合内联 SVG，让图形继承容器的 `color`。外链图片需要用明确的黑版或白版，不依赖页面颜色继承。
- **尺寸与留白**：所有版本使用 `0 0 36 36` 视口，推荐 36 px，不小于 16 px。彩色底板为 30 × 30，四周自带 3 单位留白；与相邻元素保持至少 4 个母版单位的间隔，不裁掉画布，不压缩宽高比。
- **避免**：不拉伸、不旋转、不加阴影或渐变，也不要拿折角单独作为按钮图标。

| 部件 | 色值 |
| --- | --- |
| 浅蓝底板 / 边线 | `#EDF5FF` / `#D8E5F8` |
| 首行提示 | `#245BDB` |
| 次行提示与向前折角 | `#007E80` |
| 单色深 / 浅 | `#111111` / `#FFFFFF` |
