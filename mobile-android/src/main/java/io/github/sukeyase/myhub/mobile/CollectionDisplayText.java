package io.github.sukeyase.myhub.mobile;

/** Small text adapters for the collection UI, kept free of Android view dependencies. */
final class CollectionDisplayText {
    private CollectionDisplayText() {
    }

    static String combineSummary(String totalSummary, String countSummary) {
        boolean hasTotal = totalSummary != null && !totalSummary.isEmpty();
        boolean hasCounts = countSummary != null && !countSummary.isEmpty();
        if (!hasTotal) return hasCounts ? countSummary.trim() : "";
        if (!hasCounts) return totalSummary;
        return totalSummary + " · " + countSummary.trim();
    }

    static String roleLabel(String role) {
        if (role == null || role.trim().isEmpty()) return "";
        switch (role.trim()) {
            case "main": return "角色：主资源";
            case "cover": return "角色：封面";
            case "alternateVideo": return "角色：替代视频";
            case "gallery": return "角色：图库";
            case "subtitle": return "角色：字幕";
            case "audioTrack": return "角色：音轨";
            case "attachment": return "角色：附件";
            default: return "成员";
        }
    }
}
