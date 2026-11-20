package io.github.sukeyase.myhub.mobile;

import android.graphics.Color;
import android.text.InputType;
import android.view.Gravity;
import android.view.inputmethod.EditorInfo;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.function.BiConsumer;
import java.util.function.Consumer;

import io.github.sukeyase.myhub.mobile.IconView.Icon;

import static io.github.sukeyase.myhub.mobile.MobileUi.MATCH;
import static io.github.sukeyase.myhub.mobile.MobileUi.MEDIUM;
import static io.github.sukeyase.myhub.mobile.MobileUi.WRAP;

final class ConnectionView extends LinearLayout {
    private final MobileUi ui;
    private final TextView status;
    private final Button action;
    private EditText address;
    private EditText pairCode;

    ConnectionView(MobileUi ui, MobileModel model, boolean wide, String codeDraft,
            Consumer<String> onCodeChange, BiConsumer<String, String> onPair) {
        super(ui.context);
        this.ui = ui;
        setOrientation(VERTICAL);
        ui.add(this, ui.heading("手机连接", 27), 0);

        boolean connected = model.session != null;
        LinearLayout guidance = ui.card(15);
        LinearLayout top = ui.row();
        IconView icon = new IconView(ui.context, Icon.DEVICE, ui.colors.primary, 24);
        icon.setBackground(ui.shape(ui.colors.primarySoft, Color.TRANSPARENT, 9));
        top.addView(icon, new LayoutParams(ui.dp(44), ui.dp(44)));
        LinearLayout description = ui.weightedColumn(top, 1, 10);
        TextView title = ui.text(connected ? "当前电脑" : "连接桌面端", 16, ui.colors.ink);
        title.setTypeface(MEDIUM);
        ui.add(description, title, 0);
        ui.add(description, ui.text(connected ? model.session.address : "手机和电脑需接入同一局域网",
                13, ui.colors.muted), 2);
        ui.add(guidance, top, 0);
        if (!connected) {
            ui.add(guidance, ui.text("在电脑端打开「设置 → 手机连接」，开启服务后填入显示的地址和配对码。",
                    14, ui.colors.muted), 10);
        }

        status = ui.liveText();
        if (connected) {
            action = ui.button("断开连接", false, view -> model.disconnect());
            ui.add(guidance, status, 8);
            ui.add(guidance, action, 12);
            ui.add(this, guidance, 12);
            return;
        }

        LinearLayout form = ui.card(15);
        address = ui.entry("192.168.1.20:5566",
                InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI, 96);
        address.setText(model.addressDraft);
        ui.observeText(address, value -> model.addressDraft = value);
        address.setImeOptions(EditorInfo.IME_ACTION_NEXT);

        pairCode = ui.entry("6 位数字", InputType.TYPE_CLASS_NUMBER, 6);
        pairCode.setText(codeDraft);
        ui.observeText(pairCode, onCodeChange);
        pairCode.setImeOptions(EditorInfo.IME_ACTION_DONE);
        address.setNextFocusForwardId(pairCode.getId());

        LinearLayout addressField = form;
        LinearLayout codeField = form;
        if (wide) {
            LinearLayout fields = ui.row();
            fields.setGravity(Gravity.TOP);
            addressField = ui.weightedColumn(fields, 3, 0);
            codeField = ui.weightedColumn(fields, 2, 12);
            ui.add(form, fields, 0);
        }
        ui.add(addressField, ui.label("电脑地址", address), 0);
        ui.add(addressField, address, 5);
        ui.add(codeField, ui.label("配对码", pairCode), wide ? 0 : 10);
        ui.add(codeField, pairCode, 5);

        action = ui.button("配对并连接", true, view ->
                onPair.accept(address.getText().toString(), pairCode.getText().toString()));
        pairCode.setOnEditorActionListener((view, id, event) -> ui.handleSubmit(id, event, action));
        ui.add(form, action, 12);
        ui.add(form, status, 8);

        if (wide) {
            LinearLayout panels = ui.row();
            panels.setGravity(Gravity.TOP);
            panels.addView(guidance, new LayoutParams(0, MATCH, 4));
            LayoutParams formParams = new LayoutParams(0, WRAP, 6);
            formParams.setMarginStart(ui.dp(12));
            panels.addView(form, formParams);
            ui.add(this, panels, 12);
        } else {
            ui.add(this, guidance, 12);
            ui.add(this, form, 10);
        }
    }

    void render(MobileModel model) {
        boolean locked = model.pairing || model.disconnecting;
        action.setEnabled(!locked);
        if (address == null) {
            status.setTextColor(ui.colors.error);
            ui.setStatus(status, model.connectionUnavailable ? "电脑暂不可用，可回到资源库重试。" : "");
            return;
        }
        address.setEnabled(!locked);
        pairCode.setEnabled(!locked);
        status.setTextColor(model.pairMessageIsError ? ui.colors.error : ui.colors.muted);
        ui.setStatus(status, model.pairMessage);
    }
}
