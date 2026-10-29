# 分类选择弹窗主题修复错误记录

2026-10-28；owner /root/category_dialog_theme_impl。

## E001 初次固定高度静态断言误报

源码复核表达式用单词边界查找 height/min-height，把 max-height 中的 height 一并命中，曾返回存在固定高度。改为在弹窗根规则内锚定属性名并精确匹配 height|min-height 后，结果确认没有固定 height/min-height。overlay 的禁止属性也单独精确检查通过。该误报没有改变源码、测试或运行行为。