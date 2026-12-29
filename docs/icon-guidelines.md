# 下一句建议 · Conversation Fold

后方未闭合的回应轮廓接到前方可编辑气泡，表达「上一轮完成 → 下一句仍可继续写」。标记用于识别下一句建议插件，不是发送按钮，也不是 DSH 官方标志。

## 使用

- **DSH Discover / 默认**：[icon.svg](../icon.svg) 与[彩色母版](../icon-kit/next-prompt-conversation-fold-color.svg) 内容相同。SVG 是透明 `36×36` 画布；Discover 自己绘制 `48×48` 外框，不要在图标里再加底板。公开索引只有在新版本发布后才会更新。
- **单色**：[黑](../icon-kit/next-prompt-conversation-fold-black.svg)用于浅底，[白](../icon-kit/next-prompt-conversation-fold-white.svg)用于深底；两者都不带底板。[Mono](../icon-kit/next-prompt-conversation-fold-mono.svg)适合内联 SVG，让图形继承容器的 `color`。外链图片需要用明确的黑版或白版，不依赖页面颜色继承。
- **尺寸与留白**：所有版本使用 `0 0 36 36` 视口，推荐 36 px，不小于 16 px。主要图形约 `22×22` 单位，四周留白约 7 单位；与相邻元素保持至少 4 个母版单位的间隔，不裁掉画布，不压缩宽高比。
- **颜色**：后方未闭合轮廓使用 DSH 蓝 `#658EFF`，前方可编辑气泡使用 DSH 青绿 `#41E1AC`。颜色只负责层级，黑白版仍保留完整轮廓和透明镂空。
- **避免**：不拉伸、不旋转、不加阴影、渐变或第二层底板；不要把气泡单独当作发送按钮，也不要把本图标当作 DSH 官方标志。

| 部件 | 色值 |
| --- | --- |
| 后方未闭合轮廓 | `#658EFF` |
| 前方可编辑气泡 | `#41E1AC` |
| 单色深 / 浅 | `#111111` / `#FFFFFF` |
