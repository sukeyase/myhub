# 本任务错误与处理

1. 初次资源文件搜索范围过宽导致输出截断；改为具体配置、分发器和测试逐段读取，未把截断内容当完整矩阵。
2. 查文件夹卡片时误猜 `src/components/FolderCard.vue`，查 CRUD 时误猜 `useResourceData.ts`；`rg` 报不存在后按实际 `ResourceFolderCard.vue`、`ExpandableResourceFolderCard.vue`、`useResourceCRUD.ts` 复核，没有文件写入。
3. 两次 `rg` 将带 `*` 的 Windows 路径当字面路径而报错；后续使用实际文件/目录及 `-g`。没有以错误搜索结果宣称无引用。
4. 界面在操作中从浅色变深色；没有主动切主题，也未查明自动变化原因。报告只记录真实菜单与对应对象，不以此推断完整主题表现。
