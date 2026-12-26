/** 与网页版 icons.js 一致的四组节点图标 */

export interface IconItem {
  emoji: string;
  name: string;
}

export const ICON_GROUPS: Record<string, IconItem[]> = {
  状态: [
    { emoji: '✅', name: '完成' },
    { emoji: '❌', name: '失败' },
    { emoji: '⚠️', name: '警告' },
    { emoji: '❗', name: '重要' },
    { emoji: '🔒', name: '锁定' },
    { emoji: '🔓', name: '解锁' },
    { emoji: '❓', name: '疑问' },
  ],
  进度: [
    { emoji: '🔴', name: '未开始' },
    { emoji: '🟡', name: '进行中' },
    { emoji: '🟢', name: '已开始' },
    { emoji: '⏳', name: '等待中' },
    { emoji: '🔁', name: '循环' },
    { emoji: '🚀', name: '推进' },
  ],
  数字: [
    { emoji: '1️⃣', name: '一' },
    { emoji: '2️⃣', name: '二' },
    { emoji: '3️⃣', name: '三' },
    { emoji: '4️⃣', name: '四' },
    { emoji: '5️⃣', name: '五' },
    { emoji: '6️⃣', name: '六' },
    { emoji: '7️⃣', name: '七' },
  ],
  标签: [
    { emoji: '🏷️', name: '标签' },
    { emoji: '🔖', name: '书签' },
    { emoji: '📌', name: '固定' },
    { emoji: '🗂️', name: '分类' },
    { emoji: '🎯', name: '目标' },
    { emoji: '💡', name: '想法' },
    { emoji: '⭐', name: '星标' },
  ],
};

export const ALL_ICONS: IconItem[] = Object.values(ICON_GROUPS)
  .flat()
  .filter((item, index, arr) => arr.findIndex(other => other.emoji === item.emoji) === index);
