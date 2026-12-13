package io.github.sukeyase.myhub.mobile;

import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.res.Configuration;
import android.graphics.Color;
import android.text.InputType;
import android.view.Gravity;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.view.View;

import java.util.function.BiConsumer;
import java.util.function.Consumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class ConnectionView extends LinearLayout {
    private final MobileUi ui;
    private final TextView status;
    private final TextView deviceStatus;
    private final Button action;
    private Button paste;
    private EditText address;
    private EditText pairCode;

    ConnectionView(MobileUi ui, MobileModel model, boolean wide, String codeDraft,
            Consumer<String> onCodeChange, BiConsumer<String, String> onPair) {
        super(ui.context);
        this.ui = ui;
        setOrientation(VERTICAL);
        status = ui.liveText();
        ui.setStatus(status, "");
        ui.add(this, ui.heading(model.session == null ? "连接电脑" : "手机连接", 26), 0);

        if (model.session != null) {
            LinearLayout device = ui.card(16);
            LinearLayout header = ui.row();
            addDeviceIcon(header);
            LinearLayout labels = ui.weightedColumn(header, 1, 12);
            deviceStatus = ui.text("电脑已连接", 17, ui.colors.ink);
            deviceStatus.setTypeface(MEDIUM);
            deviceStatus.setAccessibilityLiveRegion(ACCESSIBILITY_LIVE_REGION_POLITE);
            ui.add(labels, deviceStatus, 0);
            TextView endpoint = ui.text(model.session.address, 14, ui.colors.muted);
            endpoint.setTextIsSelectable(true);
            ui.add(labels, endpoint, 4);
            ui.add(device, header, 0);
            ui.add(device, status, 10);
            action = ui.button("断开连接", false, view -> model.disconnect());
            LayoutParams actionParams = new LayoutParams(WRAP, WRAP);
            actionParams.topMargin = ui.dp(16);
            device.addView(action, actionParams);
            ui.add(this, device, 16);
            return;
        }
        deviceStatus = null;

        LinearLayout form = ui.card(16);
        address = ui.entry("粘贴电脑地址",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI, 128);
        address.setText(model.addressDraft);
        TextView legacyWarning = ui.text(
                "旧版 HTTP 地址未加密。同一网络中的设备可能看到配对码、会话和资料。仅在可信局域网内使用；新版电脑请重新复制带 SHA-256 指纹的 HTTPS 地址。",
                13, ui.colors.error);
        legacyWarning.setLineSpacing(ui.dp(3), 1);
        legacyWarning.setVisibility(LanEndpoint.hasExplicitLegacyHttpScheme(model.addressDraft)
                ? View.VISIBLE : View.GONE);
        ui.observeText(address, value -> {
            model.addressDraft = value;
            legacyWarning.setVisibility(LanEndpoint.hasExplicitLegacyHttpScheme(value)
                    ? View.VISIBLE : View.GONE);
        });
        address.setImeOptions(EditorInfo.IME_ACTION_NEXT);

        pairCode = ui.entry("6 位数字", InputType.TYPE_CLASS_NUMBER, 6);
        pairCode.setText(codeDraft);
        ui.observeText(pairCode, onCodeChange);
        pairCode.setImeOptions(EditorInfo.IME_ACTION_DONE);
        address.setNextFocusForwardId(pairCode.getId());
        address.setNextFocusDownId(pairCode.getId());

        ui.add(form, ui.label("电脑地址", address), 0);
        ui.add(form, address, 6);
        ui.add(form, legacyWarning, 4);
        ui.add(form, ui.label("配对码", pairCode), 12);
        ui.add(form, pairCode, 6);

        action = ui.button("配对并连接", true, view ->
                onPair.accept(address.getText().toString(), pairCode.getText().toString()));
        pairCode.setOnEditorActionListener((view, id, event) -> ui.handleSubmit(id, event, action));
        paste = ui.button("粘贴配对链接", false, view -> pastePairLink(model));
        ui.add(form, paste, 12);
        ui.add(form, action, 16);
        ui.add(form, status, 10);

        LinearLayout guidance = pairingGuidance();
        Configuration configuration = getResources().getConfiguration();
        if (wide && configuration.screenWidthDp >= 640 && configuration.fontScale <= 1.3f) {
            LinearLayout panels = ui.row();
            panels.setGravity(Gravity.TOP);
            panels.addView(form, new LayoutParams(0, WRAP, 6));
            LayoutParams guidanceParams = new LayoutParams(0, WRAP, 5);
            guidanceParams.setMarginStart(ui.dp(16));
            panels.addView(guidance, guidanceParams);
            ui.add(this, panels, 16);
        } else {
            ui.add(this, form, 16);
            ui.add(this, guidance, 12);
        }
    }

    private void pastePairLink(MobileModel model) {
        ClipboardManager clipboard = ui.context.getSystemService(ClipboardManager.class);
        ClipData clip = clipboard == null ? null : clipboard.getPrimaryClip();
        CharSequence text = clip == null || clip.getItemCount() == 0 ? null : clip.getItemAt(0).getText();
        PairLink link = text == null || text.length() > 320 ? null : PairLink.parse(text.toString().trim());
        model.pairMessageIsError = link == null;
        if (link == null) {
            model.pairMessage = "剪贴板中没有有效的 myhub 配对链接。";
        } else {
            address.setText(link.endpoint);
            pairCode.setText(link.code);
            model.pairMessage = "已填入电脑地址和配对码。";
        }
        render(model);
    }

    private LinearLayout pairingGuidance() {
        LinearLayout guidance = ui.card(16);
        LinearLayout header = ui.row();
        addDeviceIcon(header);
        LinearLayout labels = ui.weightedColumn(header, 1, 12);
        ui.add(labels, ui.heading("获取配对信息", 16), 0);
        ui.add(guidance, header, 0);
        TextView instructions = ui.text(
                "在电脑端打开「设置 → 手机连接」，用手机相机扫描二维码，或复制配对链接后在这里粘贴。也可手动输入带 SHA-256 指纹的完整 HTTPS 地址和配对码。",
                14, ui.colors.ink);
        instructions.setLineSpacing(ui.dp(3), 1);
        ui.add(guidance, instructions, 10);
        ui.add(guidance, ui.text("手机和电脑需连接同一可信局域网。旧版电脑仅能手动输入 http:// 地址，并会使用未加密兼容连接。", 14, ui.colors.muted), 8);
        return guidance;
    }

    private void addDeviceIcon(LinearLayout row) {
        IconView icon = new IconView(ui.context, Icon.DEVICE, ui.colors.accentText, 24);
        icon.setBackground(ui.shape(ui.colors.primarySoft, Color.TRANSPARENT, 12));
        row.addView(icon, new LayoutParams(ui.dp(44), ui.dp(44)));
    }

    void render(MobileModel model) {
        boolean locked = model.pairing || model.disconnecting;
        action.setEnabled(!locked);
        if (deviceStatus != null) {
            String readiness = model.connectionUnavailable ? "电脑暂不可用" : "电脑已连接";
            if (!readiness.contentEquals(deviceStatus.getText())) deviceStatus.setText(readiness);
            deviceStatus.setTextColor(model.connectionUnavailable ? ui.colors.error : ui.colors.ink);
            status.setTextColor(ui.colors.error);
            ui.setStatus(status, model.connectionUnavailable ? "可回到推荐或分类重试。" : "");
            return;
        }
        paste.setEnabled(!locked);
        address.setEnabled(!locked);
        pairCode.setEnabled(!locked);
        status.setTextColor(model.pairMessageIsError ? ui.colors.error : ui.colors.muted);
        ui.setStatus(status, model.pairMessage);
    }
}
