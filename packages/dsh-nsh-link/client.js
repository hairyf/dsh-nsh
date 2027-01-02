// SPDX-License-Identifier: AGPL-3.0-only
// Pure-JS DeepSeek Harness client plugin for dsh-nsh-link.
// Uses official @deepseek-ai/dsh-client-ui-primitives and DSH desktop CSS tokens.
(function (root) {
  function factory(require) {
    var module = { exports: {} };
    var exports = module.exports;
    var React = require('react');
    var h = React.createElement;

    var primitives = {};
    try {
      primitives = require('@deepseek-ai/dsh-client-ui-primitives/client') || {};
    } catch (_err1) {
      try {
        primitives = require('@deepseek-ai/dsh-client-ui-primitives') || {};
      } catch (_err2) {
        primitives = {};
      }
    }

    var PANEL_KEY = 'dsh-nsh-link';
    var ROUTE_BASE = '/dsh-nsh-link';
    var STYLE_ID = 'dsh-nsh-link-styles';

    var TEXT = {
      zh: {
        tooltip: '连接手机 (DSH NSH)',
        title: '设备',
        subtitleOff: '本机配对尚未启用',
        subtitleOn: '本机配对已启用',
        stopPairing: '停用本机配对',
        connectPhone: '连接手机',
        gatewayOff: '配对网关未连接',
        scanHint: '用手机版 DSH NSH 扫一扫',
        enableHint: '仅在可信局域网启用。配对后，需在「已配对的设备」中单独授权会话。',
        enableBtn: '在本机启用配对',
        tabLan: '局域网',
        tabIroh: 'iroh',
        tabQuick: '临时隧道',
        tabCustom: '自定义',
        expiresIn: function (mm, ss) { return mm + ':' + ss + ' 后失效'; },
        expired: '二维码已失效',
        refreshQr: '换一个',
        copy: '复制',
        copied: '已复制',
        startIroh: '启用 iroh',
        stopIroh: '关闭 iroh',
        startQuick: '启用临时隧道',
        stopTunnel: '关闭隧道',
        startCustom: '启用自定义隧道',
        irohIdle: '内置点对点与中继传输，无需安装额外组件。',
        quickIdle: '使用 Cloudflare 临时隧道跨网连接。首次启用会自动下载并校验 cloudflared。',
        downloading: function (p) { return '正在下载 cloudflared… ' + (p != null ? p + '%' : ''); },
        verifying: '正在校验 cloudflared SHA-256…',
        starting: '正在建立连接…',
        cancel: '取消',
        retry: '重试',
        rateLimit: 'Cloudflare 暂时限制新建隧道（429）。可改用 iroh 跨网连接。',
        useIroh: '改用 iroh',
        localRetry: function (seconds) { return '本机重试倒计时 ' + seconds + ' 秒'; },
        failedPrefix: '隧道启动失败：',
        customLabel: '公网隧道地址 (https://, wss:// 或 tcp://host:port)',
        customPlaceholder: 'https://pair.example.com 或 tcp://example.com:9443',
        localForward: '请将隧道转发到本机地址：',
        pairedDevices: '已配对的设备',
        joinOther: '加入另一台电脑',
        devicesUnavailable: '设备列表不可用',
        devicesUnavailableHint: '连接配对网关后查看设备',
        noDevices: '暂无已配对的设备',
        noDevicesHint: '使用左侧二维码配对手机，或点击右上角加入另一台电脑。',
        online: '在线',
        offline: '离线',
        sessionApproved: '已授权会话',
        sessionPending: '待授权',
        approveSession: '授权会话',
        revokeSession: '撤销授权',
        remove: '移除',
        moreMethods: '更多连接方式',
        selfRelay: '自建中继',
        selfRelayDesc: '无需账号，填写自建 dsh-go-relay 地址以在公网保持连接。',
        configure: '配置',
        relayConnected: '已连接',
        relayConnecting: '连接中',
        relayError: '连接失败',
        relayOff: '未启用',
        joinTitle: '加入另一台电脑',
        joinLinkLabel: '配对链接 (dnsh://pair?...)',
        joinTokenLabel: '中继令牌（可选）',
        joinSubmit: '连接',
        relayTitle: '配置自建中继',
        relayEnableLabel: '启用自建中继',
        relayUrlLabel: '中继地址 (https:// 或 wss://)',
        relayTokenLabel: '访问令牌（可选）',
        save: '保存',
        close: '关闭',
        pathLan: '局域网',
        pathTunnel: '隧道',
        pathRelay: '中继',
        pathP2p: '直连',
      },
      en: {
        tooltip: 'Connect Phone (DSH NSH)',
        title: 'Devices',
        subtitleOff: 'Local pairing is not enabled',
        subtitleOn: 'Local pairing is active',
        stopPairing: 'Disable Pairing',
        connectPhone: 'Connect Phone',
        gatewayOff: 'Pairing gateway not connected',
        scanHint: 'Scan with DSH NSH mobile',
        enableHint: 'Enable on a trusted network. After pairing, approve session access in Paired Devices.',
        enableBtn: 'Enable Pairing on This Computer',
        tabLan: 'LAN',
        tabIroh: 'iroh',
        tabQuick: 'Quick Tunnel',
        tabCustom: 'Custom',
        expiresIn: function (mm, ss) { return 'Expires in ' + mm + ':' + ss; },
        expired: 'QR code expired',
        refreshQr: 'Refresh',
        copy: 'Copy',
        copied: 'Copied',
        startIroh: 'Enable iroh',
        stopIroh: 'Stop iroh',
        startQuick: 'Start Quick Tunnel',
        stopTunnel: 'Stop Tunnel',
        startCustom: 'Start Custom Tunnel',
        irohIdle: 'Built-in P2P + relay QUIC transport. No external binaries required.',
        quickIdle: 'Connect across networks via Cloudflare Quick Tunnel. Downloads and verifies cloudflared on first use.',
        downloading: function (p) { return 'Downloading cloudflared… ' + (p != null ? p + '%' : ''); },
        verifying: 'Verifying cloudflared SHA-256…',
        starting: 'Starting connection…',
        cancel: 'Cancel',
        retry: 'Retry',
        rateLimit: 'Cloudflare is limiting new tunnels (429). Use iroh to connect across networks.',
        useIroh: 'Use iroh',
        localRetry: function (seconds) { return 'Local retry in ' + seconds + 's'; },
        failedPrefix: 'Tunnel failed: ',
        customLabel: 'Public tunnel URL (https://, wss:// or tcp://host:port)',
        customPlaceholder: 'https://pair.example.com or tcp://example.com:9443',
        localForward: 'Forward your tunnel to local address: ',
        pairedDevices: 'Paired Devices',
        joinOther: 'Join Another Computer',
        devicesUnavailable: 'Device list unavailable',
        devicesUnavailableHint: 'Enable pairing gateway to view devices',
        noDevices: 'No paired devices yet',
        noDevicesHint: 'Scan the QR code on the left with your phone, or join another computer.',
        online: 'Online',
        offline: 'Offline',
        sessionApproved: 'Session approved',
        sessionPending: 'Approval required',
        approveSession: 'Approve Session',
        revokeSession: 'Revoke',
        remove: 'Remove',
        moreMethods: 'More Connection Methods',
        selfRelay: 'Self-Hosted Relay',
        selfRelayDesc: 'No account required. Connect across networks via your own dsh-go-relay server.',
        configure: 'Configure',
        relayConnected: 'Connected',
        relayConnecting: 'Connecting',
        relayError: 'Error',
        relayOff: 'Off',
        joinTitle: 'Join Another Computer',
        joinLinkLabel: 'Pairing link (dnsh://pair?...)',
        joinTokenLabel: 'Relay token (optional)',
        joinSubmit: 'Join',
        relayTitle: 'Self-Hosted Relay',
        relayEnableLabel: 'Enable relay',
        relayUrlLabel: 'Relay URL (https:// or wss://)',
        relayTokenLabel: 'Access token (optional)',
        save: 'Save',
        close: 'Close',
        pathLan: 'LAN',
        pathTunnel: 'Tunnel',
        pathRelay: 'Relay',
        pathP2p: 'P2P',
      },
    };

    function pickLocale() {
      try {
        var lang = (typeof navigator !== 'undefined' && navigator.language) || 'zh';
        return String(lang).toLowerCase().startsWith('zh') ? TEXT.zh : TEXT.en;
      } catch (_err) {
        return TEXT.zh;
      }
    }

    function ensureStyles() {
      if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
      var style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = [
        '.dnl-page{box-sizing:border-box;width:100%;height:100%;overflow-y:auto;padding:calc(var(--dsh-frame-top-clearance, 0px) + 28px) 32px 48px;background:var(--dsw-alias-bg-base, transparent);color:var(--dsw-alias-label-primary, inherit);font-family:inherit;}',
        '.dnl-container{max-width:960px;margin:0 auto;display:flex;flex-direction:column;gap:20px;}',
        '.dnl-header{display:flex;align-items:flex-start;justify-content:space-between;gap:16px;flex-wrap:wrap;}',
        '.dnl-title{margin:0;font-size:24px;font-weight:600;line-height:1.25;letter-spacing:-0.01em;}',
        '.dnl-subtitle{margin:4px 0 0;font-size:13px;color:var(--dsw-alias-label-secondary, rgba(128,128,128,0.9));}',
        '.dnl-grid{display:grid;grid-template-columns:minmax(290px, 360px) minmax(0, 1fr);gap:18px;align-items:start;}',
        '@media (max-width: 780px){.dnl-page{padding:20px 16px 36px;}.dnl-grid{grid-template-columns:1fr;}}',
        '.dnl-col{display:flex;flex-direction:column;gap:16px;min-width:0;}',
        '.dnl-card{border:1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.22));border-radius:var(--dsw-radius-lg, 14px);background:var(--dsw-alias-bg-elevated, var(--dsw-specific-sidebar-fill, rgba(128,128,128,0.04)));padding:18px;display:flex;flex-direction:column;gap:14px;}',
        '.dnl-card-head{display:flex;align-items:center;justify-content:space-between;gap:12px;}',
        '.dnl-card-title{margin:0;font-size:15px;font-weight:600;line-height:1.3;}',
        '.dnl-card-sub{margin:2px 0 0;font-size:12px;color:var(--dsw-alias-label-secondary, rgba(128,128,128,0.88));}',
        '.dnl-divider{height:1px;background:var(--dsw-alias-border-subtle, rgba(128,128,128,0.18));width:100%;}',
        '.dnl-empty-box{border:1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.18));border-radius:var(--dsw-radius-md, 10px);padding:28px 18px;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:12px;background:var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.03));}',
        '.dnl-page [role="tab"]{padding-inline:4px;white-space:nowrap;}',
        '.dnl-tabs{--segmented-tabs-inset:2px;position:relative;display:grid;padding:var(--segmented-tabs-inset);border-radius:calc(var(--dsw-radius-md, 10px) + var(--segmented-tabs-inset));background:var(--dsw-alias-bg-module-platform, var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.1)));}',
        '.dnl-tabs-indicator{position:absolute;inset:var(--segmented-tabs-inset) auto var(--segmented-tabs-inset) var(--segmented-tabs-inset);box-sizing:border-box;border:0.5px solid var(--dsw-alias-border-l3, var(--dsw-alias-border-subtle, rgba(15,23,42,0.14)));border-radius:var(--dsw-radius-md, 10px);background:var(--dsw-alias-bg-layer-3, var(--dsw-alias-bg-elevated, #ffffff));transition:transform 180ms ease;pointer-events:none;}',
        '.dnl-tab{position:relative;z-index:1;display:inline-flex;align-items:center;justify-content:center;height:30px;padding:0 8px;border:none;border-radius:var(--dsw-radius-md, 10px);background:transparent;color:var(--dsw-alias-label-secondary, inherit);font:inherit;font-size:13px;line-height:20px;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;transition:color 180ms ease;}',
        '.dnl-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary, inherit);font-weight:500;}',
        '.dnl-tab-panel{display:flex;flex-direction:column;gap:14px;}',
        '.dnl-qr-wrap{background:#ffffff;border-radius:12px;padding:14px;display:flex;align-items:center;justify-content:center;align-self:center;width:100%;max-width:252px;box-sizing:border-box;border:1px solid rgba(0,0,0,0.08);}',
        '.dnl-qr-meta{display:flex;align-items:center;justify-content:space-between;font-size:12px;color:var(--dsw-alias-label-secondary, rgba(128,128,128,0.9));}',
        '.dnl-copy-row{display:flex;align-items:center;gap:8px;padding:6px 10px;border-radius:var(--dsw-radius-md, 8px);border:1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.22));background:var(--dsw-alias-bg-base, transparent);}',
        '.dnl-code{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;min-width:0;}',
        '.dnl-endpoint{text-align:center;font-size:12px;color:var(--dsw-alias-label-secondary, rgba(128,128,128,0.9));word-break:break-all;}',
        '.dnl-section-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary, rgba(128,128,128,0.88));margin:2px 0 -8px;}',
        '.dnl-device-list{display:flex;flex-direction:column;gap:10px;}',
        '.dnl-device-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:12px;border-radius:var(--dsw-radius-md, 10px);border:1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.18));background:var(--dsw-alias-bg-base, transparent);flex-wrap:wrap;}',
        '.dnl-device-info{display:flex;flex-direction:column;gap:4px;min-width:0;flex:1;}',
        '.dnl-device-name{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:500;}',
        '.dnl-device-meta{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary, rgba(128,128,128,0.88));flex-wrap:wrap;}',
        '.dnl-device-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap;}',
        '.dnl-error{font-size:12px;color:#e5484d;background:rgba(229,72,77,0.1);border:1px solid rgba(229,72,77,0.25);border-radius:8px;padding:8px 10px;line-height:1.45;}',
        '.dnl-field{display:flex;flex-direction:column;gap:6px;}',
        '.dnl-label{font-size:12px;font-weight:500;color:var(--dsw-alias-label-secondary, inherit);}',
        '.dnl-footer-btn{position:relative;display:inline-flex;align-items:center;justify-content:center;width:36px;height:36px;border:none;border-radius:12px;background:transparent;color:var(--dsw-alias-label-secondary, currentColor);cursor:pointer;padding:0;transition:background .15s,color .15s;}',
        '.dnl-footer-btn:hover{background:var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.14));color:var(--dsw-alias-label-primary, currentColor);}',
        '.dnl-footer-icon-wrap{position:relative;display:inline-flex;align-items:center;justify-content:center;width:20px;height:20px;}',
        '.dnl-footer-dot{position:absolute;top:0px;right:1px;width:6px;height:6px;border-radius:999px;background:#3b82f6;box-shadow:0 0 0 1.5px var(--dsw-specific-sidebar-fill, #ffffff);}',
        '.dnl-fallback-btn{display:inline-flex;align-items:center;justify-content:center;gap:6px;height:32px;padding:0 12px;border-radius:8px;border:1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.28));background:transparent;color:inherit;font-size:13px;font-weight:500;cursor:pointer;}',
        '.dnl-fallback-btn[data-primary="true"]{background:var(--dsw-alias-brand-primary, #1f2937);color:#ffffff;border-color:transparent;}',
        '.dnl-fallback-btn:disabled{opacity:0.55;cursor:not-allowed;}',
        '.dnl-fallback-input{width:100%;box-sizing:border-box;height:34px;padding:0 10px;border-radius:8px;border:1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.28));background:var(--dsw-alias-bg-base, transparent);color:inherit;font-size:13px;}',
        '.dnl-fallback-tag{display:inline-flex;align-items:center;height:20px;padding:0 7px;border-radius:999px;font-size:11px;background:var(--dsw-alias-bg-layer-1, rgba(128,128,128,0.14));color:var(--dsw-alias-label-secondary, inherit);}',
        '.dnl-modal-backdrop{position:fixed;inset:0;z-index:1000;background:rgba(0,0,0,0.45);display:flex;align-items:center;justify-content:center;padding:16px;}',
        '.dnl-modal-card{width:100%;max-width:440px;border-radius:14px;padding:20px;background:var(--dsw-alias-bg-elevated, var(--dsw-alias-bg-base, #1e1e20));border:1px solid var(--dsw-alias-border-subtle, rgba(128,128,128,0.25));display:flex;flex-direction:column;gap:14px;box-shadow:0 16px 40px rgba(0,0,0,0.3);}',
      ].join('\n');
      document.head.appendChild(style);
    }

    // ── Official UI Primitive Wrappers (aligned with @deepseek-ai/dsh-client-ui-primitives@0.4.0-rc.2) ──

    function UiButton(props) {
      var mergedStyle = props.danger
        ? Object.assign({ color: '#e5484d', borderColor: 'rgba(229,72,77,0.32)' }, props.style || {})
        : props.style;
      if (primitives.Button) {
        var variant = props.primary ? 'primary' : props.ghost ? 'ghost' : 'outline';
        return h(primitives.Button, {
          variant: variant,
          size: props.size || 'sm',
          disabled: props.disabled,
          onClick: props.onClick,
          style: mergedStyle,
        }, props.children);
      }
      return h('button', {
        type: 'button',
        className: 'dnl-fallback-btn',
        'data-primary': props.primary ? 'true' : 'false',
        disabled: props.disabled,
        onClick: props.onClick,
        style: mergedStyle,
      }, props.children);
    }

    function UiSegmentedTabs(props) {
      if (primitives.SegmentedTabs) {
        return h(primitives.SegmentedTabs, {
          items: props.items,
          value: props.value,
          onChange: props.onChange,
          label: props.label,
          size: props.size || 'sm',
        });
      }
      var items = props.items || [];
      var activeIndex = Math.max(0, items.findIndex(function (item) { return item.value === props.value; }));
      var count = Math.max(1, items.length);
      return h('div', {
        role: 'tablist',
        'aria-label': props.label,
        'data-size': props.size || 'sm',
        className: 'dnl-tabs',
        style: { gridTemplateColumns: 'repeat(' + count + ', minmax(0, 1fr))' },
      },
        h('span', {
          'aria-hidden': 'true',
          className: 'dnl-tabs-indicator',
          style: {
            width: 'calc((100% - 2 * var(--segmented-tabs-inset)) / ' + count + ')',
            transform: 'translateX(' + (activeIndex * 100) + '%)',
          },
        }),
        items.map(function (item) {
          var selected = item.value === props.value;
          return h('button', {
            key: item.value,
            id: item.id,
            type: 'button',
            role: 'tab',
            className: 'dnl-tab',
            'aria-selected': selected ? 'true' : 'false',
            'aria-controls': item.panelId,
            tabIndex: selected ? 0 : -1,
            onClick: function () { props.onChange(item.value); },
          }, item.label);
        })
      );
    }

    function UiInput(props) {
      if (primitives.Input) {
        return h(primitives.Input, {
          value: props.value,
          placeholder: props.placeholder,
          type: props.type || 'text',
          onChange: function (e) {
            props.onChange(typeof e === 'string' ? e : e && e.target ? e.target.value : '');
          },
        });
      }
      return h('input', {
        className: 'dnl-fallback-input',
        type: props.type || 'text',
        value: props.value,
        placeholder: props.placeholder,
        onChange: function (e) { props.onChange(e.target.value); },
      });
    }

    function UiSwitch(props) {
      if (primitives.Switch) {
        return h(primitives.Switch, {
          checked: Boolean(props.checked),
          label: props.label || '',
          onChange: function (val) {
            props.onChange(typeof val === 'boolean' ? val : Boolean(val && val.target && val.target.checked));
          },
        });
      }
      return h('input', {
        type: 'checkbox',
        'aria-label': props.label || '',
        checked: Boolean(props.checked),
        onChange: function (e) { props.onChange(e.target.checked); },
      });
    }

    function UiTag(props) {
      if (primitives.Tag) {
        return h(primitives.Tag, { tone: props.tone || 'neutral' }, props.children);
      }
      return h('span', { className: 'dnl-fallback-tag' }, props.children);
    }

    function UiStateDot(props) {
      if (primitives.StateDot) {
        return h(primitives.StateDot, { state: props.online ? 'done' : 'idle' });
      }
      return h('span', {
        style: {
          display: 'inline-block',
          width: 8,
          height: 8,
          borderRadius: 999,
          background: props.online ? '#22c55e' : 'rgba(128,128,128,0.45)',
        },
      });
    }

    function UiTooltip(props) {
      if (primitives.Tooltip) {
        return h(primitives.Tooltip, { label: props.content, side: props.side || 'right' }, props.children);
      }
      return h('span', { title: props.content }, props.children);
    }

    function UiModal(props) {
      if (!props.open) return null;
      if (primitives.Modal) {
        return h(primitives.Modal, {
          open: true,
          title: props.title,
          closeLabel: props.closeLabel || 'Close',
          onClose: props.onClose,
          footer: props.footer,
        }, props.children);
      }
      return h('div', { className: 'dnl-modal-backdrop', onClick: props.onClose },
        h('div', {
          className: 'dnl-modal-card',
          onClick: function (e) { e.stopPropagation(); },
        },
          h('div', { className: 'dnl-card-head' },
            h('h3', { className: 'dnl-card-title' }, props.title),
            h(UiButton, { onClick: props.onClose }, '×')
          ),
          props.children,
          props.footer ? h('div', { style: { display: 'flex', justifyContent: 'flex-end', gap: 8 } }, props.footer) : null
        )
      );
    }

    // ── Icons (Smartphone + Wireless Link, NOT a computer icon) ──────────────

    function PhoneLinkIcon(props) {
      var size = (props && props.size) || 20;
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: '1.75',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      },
        h('rect', { x: 5.5, y: 2.25, width: 13, height: 19.5, rx: 2.75 }),
        h('path', { d: 'M10.5 18.25h3' }),
        h('path', { d: 'M9.25 9.5a3.8 3.8 0 0 1 5.5 0' }),
        h('path', { d: 'M10.8 11.75a1.7 1.7 0 0 1 2.4 0' }),
        h('circle', { cx: 12, cy: 14.1, r: 0.75, fill: 'currentColor', stroke: 'none' })
      );
    }

    function SignalIcon() {
      return h('svg', {
        width: 28,
        height: 28,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: '1.6',
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        style: { opacity: 0.75 },
      },
        h('circle', { cx: 12, cy: 12, r: 1.5, fill: 'currentColor' }),
        h('path', { d: 'M8.5 8.5a5 5 0 0 0 0 7' }),
        h('path', { d: 'M15.5 8.5a5 5 0 0 1 0 7' }),
        h('path', { d: 'M5.5 5.5a9.2 9.2 0 0 0 0 13' }),
        h('path', { d: 'M18.5 5.5a9.2 9.2 0 0 1 0 13' })
      );
    }

    function QrCodeSvg(props) {
      var rows = props.rows || [];
      var size = rows.length;
      if (!size) return null;
      var rects = [];
      for (var y = 0; y < size; y++) {
        var row = rows[y];
        for (var x = 0; x < row.length; x++) {
          if (row.charCodeAt(x) === 49) {
            rects.push(h('rect', { key: y + ':' + x, x: x, y: y, width: 1, height: 1, fill: '#111111' }));
          }
        }
      }
      return h('div', { className: 'dnl-qr-wrap' },
        h('svg', {
          viewBox: '0 0 ' + size + ' ' + size,
          width: '100%',
          style: { display: 'block', shapeRendering: 'crispEdges' },
          role: 'img',
          'aria-label': 'QR Code',
        }, rects)
      );
    }

    // ── API Client ───────────────────────────────────────────────────────────

    async function apiGetStatus() {
      var res = await fetch(ROUTE_BASE + '/status', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return res.json();
    }

    async function apiAction(payload) {
      var res = await fetch(ROUTE_BASE + '/action', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      var data = await res.json().catch(function () { return {}; });
      if (!res.ok) {
        throw new Error((data && data.error && data.error.code) || ('HTTP ' + res.status));
      }
      return data;
    }

    function shortEndpoint(url) {
      if (!url) return '';
      if (url.startsWith('iroh://')) {
        var id = url.slice('iroh://'.length);
        return 'iroh · ' + id.slice(0, 8) + '…' + id.slice(-4);
      }
      return url.replace(/^wss:\/\//, '');
    }

    // ── Sidebar Footer Entry ─────────────────────────────────────────────────

    function createFooterAction(ctx) {
      return function DshNshLinkFooterAction() {
        ensureStyles();
        var t = pickLocale();
        var _useState = React.useState(false);
        var active = _useState[0];
        var setActive = _useState[1];

        React.useEffect(function () {
          var alive = true;
          function poll() {
            apiGetStatus().then(function (snap) {
              if (!alive) return;
              var hasOnline = Boolean(snap && snap.gateway && (snap.gateway.devices || []).some(function (d) { return d.online; }));
              setActive(Boolean(snap && snap.enabled && (hasOnline || snap.pairing)));
            }).catch(function () {});
          }
          poll();
          var timer = setInterval(poll, 10000);
          return function () {
            alive = false;
            clearInterval(timer);
          };
        }, []);

        return h(UiTooltip, { content: t.tooltip },
          h('button', {
            type: 'button',
            className: 'dnl-footer-btn',
            'aria-label': t.tooltip,
            onClick: function () {
              if (ctx && ctx.layout && typeof ctx.layout.selectPanel === 'function') {
                ctx.layout.selectPanel(PANEL_KEY);
              }
            },
          },
            h('span', { className: 'dnl-footer-icon-wrap' },
              h(PhoneLinkIcon, { size: 20 }),
              active ? h('span', { className: 'dnl-footer-dot' }) : null
            )
          )
        );
      };
    }

    // ── Main Devices Page ────────────────────────────────────────────────────

    function DevicesPage() {
      ensureStyles();
      var t = pickLocale();
      var _snap = React.useState(null);
      var snap = _snap[0];
      var setSnap = _snap[1];

      var _tab = React.useState('lan');
      var tab = _tab[0];
      var setTab = _tab[1];

      var _busy = React.useState(false);
      var busy = _busy[0];
      var setBusy = _busy[1];

      var _err = React.useState(null);
      var err = _err[0];
      var setErr = _err[1];

      var _copied = React.useState(false);
      var copied = _copied[0];
      var setCopied = _copied[1];

      var _now = React.useState(Date.now());
      var now = _now[0];
      var setNow = _now[1];

      var _customUrl = React.useState('');
      var customUrl = _customUrl[0];
      var setCustomUrl = _customUrl[1];

      var _joinOpen = React.useState(false);
      var joinOpen = _joinOpen[0];
      var setJoinOpen = _joinOpen[1];
      var _joinLink = React.useState('');
      var joinLink = _joinLink[0];
      var setJoinLink = _joinLink[1];
      var _joinToken = React.useState('');
      var joinToken = _joinToken[0];
      var setJoinToken = _joinToken[1];

      var _relayOpen = React.useState(false);
      var relayOpen = _relayOpen[0];
      var setRelayOpen = _relayOpen[1];
      var _relayEnabled = React.useState(false);
      var relayEnabled = _relayEnabled[0];
      var setRelayEnabled = _relayEnabled[1];
      var _relayUrl = React.useState('');
      var relayUrl = _relayUrl[0];
      var setRelayUrl = _relayUrl[1];
      var _relayToken = React.useState('');
      var relayToken = _relayToken[0];
      var setRelayToken = _relayToken[1];

      React.useEffect(function () {
        var alive = true;
        function load() {
          apiGetStatus().then(function (data) {
            if (!alive) return;
            setSnap(data);
            if (data && data.tunnel && data.tunnel.customUrl) {
              setCustomUrl(function (prev) { return prev || data.tunnel.customUrl; });
            }
          }).catch(function () {});
        }
        load();
        var pollTimer = setInterval(load, 2500);
        var clockTimer = setInterval(function () { setNow(Date.now()); }, 1000);
        return function () {
          alive = false;
          clearInterval(pollTimer);
          clearInterval(clockTimer);
        };
      }, []);

      function runAction(payload, onDone) {
        setBusy(true);
        setErr(null);
        apiAction(payload)
          .then(function (data) {
            setSnap(data);
            if (onDone) onDone(data);
          })
          .catch(function (failure) {
            setErr(failure && failure.message ? failure.message : 'failed');
          })
          .finally(function () {
            setBusy(false);
          });
      }

      function copyLink(text) {
        if (!text) return;
        if (typeof navigator !== 'undefined' && navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            setCopied(true);
            setTimeout(function () { setCopied(false); }, 1800);
          }).catch(function () {});
        }
      }

      var enabled = Boolean(snap && snap.enabled);
      var gw = (snap && snap.gateway) || null;
      var tun = (snap && snap.tunnels && snap.tunnels[tab]) || (snap && snap.tunnel) || { mode: 'iroh', status: 'off' };
      var devices = (gw && gw.devices) || [];
      var relay = (gw && gw.relay) || { enabled: false, status: 'off', url: null };

      var activePairing = null;
      if (tab === 'lan') {
        activePairing = snap && snap.pairing;
      } else if (tun.mode === tab && tun.status === 'ready') {
        activePairing = snap.tunnels ? tun.pairing : snap.tunnelPairing;
      }

      var remainingSec = activePairing && activePairing.expires
        ? Math.max(0, Math.floor((activePairing.expires - now) / 1000))
        : 0;
      var mm = String(Math.floor(remainingSec / 60));
      var ss = String(remainingSec % 60).padStart(2, '0');

      function renderPairingBody() {
        var tabItems = [
          { value: 'lan', label: t.tabLan, id: 'dnl-tab-lan', panelId: 'dnl-panel-lan' },
          { value: 'iroh', label: t.tabIroh, id: 'dnl-tab-iroh', panelId: 'dnl-panel-iroh' },
          { value: 'quick', label: t.tabQuick, id: 'dnl-tab-quick', panelId: 'dnl-panel-quick' },
          { value: 'custom', label: t.tabCustom, id: 'dnl-tab-custom', panelId: 'dnl-panel-custom' },
        ];

        var tabBar = h(UiSegmentedTabs, {
          items: tabItems,
          value: tab,
          onChange: function (nextTab) {
            setTab(nextTab);
            setErr(null);
          },
          label: t.connectPhone,
          size: 'sm',
        });

        var body = null;
        var st = tun.mode === tab ? tun.status : 'off';
        var isLan = tab === 'lan';
        function stopTunnel() {
          runAction({ action: 'tunnel', mode: 'stop', target: tab });
        }
        if (isLan && !enabled) {
          body = h('div', { className: 'dnl-empty-box' },
            h(SignalIcon),
            h('div', { style: { fontSize: 13, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary, inherit)' } }, t.enableHint),
            h(UiButton, {
              primary: true,
              disabled: busy,
              onClick: function () { runAction({ action: 'start' }); },
            }, t.enableBtn)
          );
        } else if (isLan || st === 'ready') {
          var refresh = h(UiButton, {
            size: 'sm',
            disabled: busy,
            onClick: function () { runAction({ action: 'pair', renew: true }); },
          }, t.refreshQr);
          var qr = activePairing && remainingSec > 0
            ? h(React.Fragment, null,
                h(QrCodeSvg, { rows: activePairing.qrRows }),
                h('div', { className: 'dnl-qr-meta' }, h('span', null, t.expiresIn(mm, ss)), refresh),
                h('div', { className: 'dnl-copy-row' },
                  h('span', { className: 'dnl-code' }, activePairing.link),
                  h(UiButton, { size: 'sm', onClick: function () { copyLink(activePairing.link); } }, copied ? t.copied : t.copy)
                )
              )
            : h('div', { className: 'dnl-empty-box' }, t.expired, refresh);
          body = isLan ? qr : h(React.Fragment, null,
            qr,
            h('div', { className: 'dnl-endpoint' }, shortEndpoint(tun.url)),
            tab === 'custom' && tun.localAddress
              ? h('div', { className: 'dnl-endpoint' }, t.localForward + tun.localAddress)
              : null,
            h(UiButton, {
              disabled: busy,
              style: { width: '100%' },
              onClick: stopTunnel,
            }, tab === 'iroh' ? t.stopIroh : t.stopTunnel)
          );
        } else if (st === 'downloading' || st === 'verifying' || st === 'starting') {
          var statusLabel = st === 'downloading'
            ? t.downloading(tun.progress)
            : st === 'verifying'
              ? t.verifying
              : t.starting;
          body = h('div', { className: 'dnl-empty-box' },
            h('div', { style: { fontSize: 13 } }, statusLabel),
            h(UiButton, {
              disabled: busy,
              onClick: stopTunnel,
            }, t.cancel)
          );
        } else {
          var limited = tab === 'quick' && st === 'failed' && tun.error === 'rate-limit';
          var retryIn = limited ? Math.max(0, Math.ceil(((tun.retryAt || 0) - Date.now()) / 1000)) : 0;
          var failedBanner = st === 'failed'
            ? h('div', { className: 'dnl-error' },
                tun.error === 'rate-limit' ? t.rateLimit : (t.failedPrefix + (tun.error || 'unknown'))
              )
            : null;

          if (tab === 'custom') {
            body = h('div', { style: { display: 'flex', flexDirection: 'column', gap: 10 } },
              failedBanner,
              h('div', { className: 'dnl-field' },
                h('label', { className: 'dnl-label' }, t.customLabel),
                h(UiInput, {
                  value: customUrl,
                  placeholder: t.customPlaceholder,
                  onChange: setCustomUrl,
                })
              ),
              h(UiButton, {
                primary: true,
                disabled: busy || !customUrl.trim(),
                onClick: function () { runAction({ action: 'tunnel', mode: 'custom', url: customUrl.trim() }); },
              }, t.startCustom)
            );
          } else {
            body = h('div', { className: 'dnl-empty-box' },
              failedBanner,
              h('div', { style: { fontSize: 13, lineHeight: 1.5, color: 'var(--dsw-alias-label-secondary, inherit)' } },
                tab === 'iroh' ? t.irohIdle : t.quickIdle
              ),
              limited ? h(UiButton, {
                primary: true,
                disabled: busy,
                onClick: function () {
                  setTab('iroh');
                  setErr(null);
                  var iroh = snap.tunnels && snap.tunnels.iroh;
                  if (!iroh || iroh.status === 'off' || iroh.status === 'failed') {
                    runAction({ action: 'tunnel', mode: 'iroh' });
                  } else if (iroh.status === 'ready' && (!iroh.pairing || iroh.pairing.expires <= Date.now())) {
                    runAction({ action: 'pair', renew: true });
                  }
                },
              }, t.useIroh) : null,
              h(UiButton, {
                primary: !limited,
                disabled: busy || retryIn > 0,
                onClick: function () { runAction({ action: 'tunnel', mode: tab }); },
              }, retryIn ? t.localRetry(retryIn) : st === 'failed' ? t.retry : (tab === 'iroh' ? t.startIroh : t.startQuick))
            );
          }
        }

        return h(React.Fragment, null,
          tabBar,
          h('div', {
            id: 'dnl-panel-' + tab,
            role: 'tabpanel',
            'aria-labelledby': 'dnl-tab-' + tab,
            className: 'dnl-tab-panel',
          }, body)
        );
      }

      function pathLabel(p) {
        if (p === 'remote') return 'DSH Remote';
        if (p === 'lan') return t.pathLan;
        if (p === 'tunnel') return t.pathTunnel;
        if (p === 'relay') return t.pathRelay;
        if (p === 'p2p') return t.pathP2p;
        return null;
      }

      function relayStatusLabel(st) {
        if (st === 'connected') return t.relayConnected;
        if (st === 'connecting') return t.relayConnecting;
        if (st === 'error') return t.relayError;
        return t.relayOff;
      }

      return h('div', { className: 'dnl-page' },
        h('div', { className: 'dnl-container' },
          // Header
          h('div', { className: 'dnl-header' },
            h('div', null,
              h('h1', { className: 'dnl-title' }, t.title),
              h('p', { className: 'dnl-subtitle' },
                enabled && gw ? (t.subtitleOn + ' · ' + gw.name) : t.subtitleOff
              )
            ),
            enabled ? h(UiButton, {
              disabled: busy,
              onClick: function () { runAction({ action: 'stop' }); },
            }, t.stopPairing) : null
          ),

          err ? h('div', { className: 'dnl-error' }, err) : null,

          // Main 2-column grid
          h('div', { className: 'dnl-grid' },
            // Left: Connect Phone
            h('div', { className: 'dnl-col' },
              h('div', { className: 'dnl-card' },
                h('div', null,
                  h('h2', { className: 'dnl-card-title' }, t.connectPhone),
                  h('p', { className: 'dnl-card-sub' }, enabled ? t.scanHint : t.gatewayOff)
                ),
                renderPairingBody()
              )
            ),

            // Right: Paired Devices + More Connection Methods
            h('div', { className: 'dnl-col' },
              h('div', { className: 'dnl-card' },
                h('div', { className: 'dnl-card-head' },
                  h('h2', { className: 'dnl-card-title' }, t.pairedDevices),
                  h(UiButton, {
                    disabled: busy,
                    onClick: function () { setJoinOpen(true); },
                  }, t.joinOther)
                ),
                h('div', { className: 'dnl-divider' }),
                !enabled
                  ? h('div', { className: 'dnl-empty-box', style: { border: 'none', background: 'transparent' } },
                      h(PhoneLinkIcon, { size: 24 }),
                      h('div', { style: { fontSize: 14, fontWeight: 500 } }, t.devicesUnavailable),
                      h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, inherit)' } }, t.devicesUnavailableHint)
                    )
                  : devices.length === 0
                    ? h('div', { className: 'dnl-empty-box', style: { border: 'none', background: 'transparent' } },
                        h(PhoneLinkIcon, { size: 24 }),
                        h('div', { style: { fontSize: 14, fontWeight: 500 } }, t.noDevices),
                        h('div', { style: { fontSize: 12, color: 'var(--dsw-alias-label-secondary, inherit)' } }, t.noDevicesHint)
                      )
                    : h('div', { className: 'dnl-device-list' },
                        devices.map(function (dev) {
                          var pText = pathLabel(dev.path);
                          return h('div', { key: dev.id, className: 'dnl-device-row' },
                            h('div', { className: 'dnl-device-info' },
                              h('div', { className: 'dnl-device-name' },
                                h(UiStateDot, { online: dev.online }),
                                h('span', null, dev.name || dev.id),
                                dev.platform ? h(UiTag, null, dev.platform) : null
                              ),
                              h('div', { className: 'dnl-device-meta' },
                                h('span', null, dev.online ? t.online : t.offline),
                                pText ? h(UiTag, null, pText) : null,
                                !dev.computer
                                  ? h(UiTag, { tone: dev.sessionAccess ? 'success' : 'warning' },
                                      dev.sessionAccess ? t.sessionApproved : t.sessionPending
                                    )
                                  : null
                              )
                            ),
                            h('div', { className: 'dnl-device-actions' },
                              !dev.computer
                                ? (dev.sessionAccess
                                    ? h(UiButton, {
                                        disabled: busy,
                                        onClick: function () { runAction({ action: 'revoke', id: dev.id }); },
                                      }, t.revokeSession)
                                    : h(UiButton, {
                                        primary: true,
                                        disabled: busy,
                                        onClick: function () { runAction({ action: 'approve', id: dev.id }); },
                                      }, t.approveSession))
                                : null,
                              h(UiButton, {
                                danger: true,
                                disabled: busy,
                                onClick: function () { runAction({ action: 'remove', id: dev.id }); },
                              }, t.remove)
                            )
                          );
                        })
                      )
              ),

              h('div', { className: 'dnl-section-label' }, t.moreMethods),

              // Self-hosted Relay card
              h('div', { className: 'dnl-card' },
                h('div', { className: 'dnl-card-head' },
                  h('div', null,
                    h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
                      h('h3', { className: 'dnl-card-title' }, t.selfRelay),
                      h(UiTag, {
                        tone: relay.status === 'connected' ? 'success' : relay.status === 'error' ? 'danger' : 'neutral',
                      }, relayStatusLabel(relay.status))
                    ),
                    h('p', { className: 'dnl-card-sub' }, relay.url || t.selfRelayDesc)
                  ),
                  h(UiButton, {
                    disabled: busy,
                    onClick: function () {
                      setRelayEnabled(Boolean(relay.enabled));
                      setRelayUrl(relay.url || '');
                      setRelayToken('');
                      setRelayOpen(true);
                    },
                  }, t.configure)
                )
              )
            )
          )
        ),

        // Join Another Computer Modal
        h(UiModal, {
          open: joinOpen,
          title: t.joinTitle,
          closeLabel: t.close,
          onClose: function () { setJoinOpen(false); },
          footer: h(React.Fragment, null,
            h(UiButton, { onClick: function () { setJoinOpen(false); } }, t.close),
            h(UiButton, {
              primary: true,
              disabled: busy || !joinLink.trim(),
              onClick: function () {
                runAction(
                  { action: 'join', link: joinLink.trim(), relayToken: joinToken.trim() || undefined },
                  function () {
                    setJoinOpen(false);
                    setJoinLink('');
                    setJoinToken('');
                  }
                );
              },
            }, t.joinSubmit)
          ),
        },
          h('div', { className: 'dnl-field' },
            h('label', { className: 'dnl-label' }, t.joinLinkLabel),
            h(UiInput, { value: joinLink, placeholder: 'dnsh://pair?v=1&...', onChange: setJoinLink })
          ),
          h('div', { className: 'dnl-field' },
            h('label', { className: 'dnl-label' }, t.joinTokenLabel),
            h(UiInput, { value: joinToken, type: 'password', placeholder: '', onChange: setJoinToken })
          )
        ),

        // Self-hosted Relay Modal
        h(UiModal, {
          open: relayOpen,
          title: t.relayTitle,
          closeLabel: t.close,
          onClose: function () { setRelayOpen(false); },
          footer: h(React.Fragment, null,
            h(UiButton, { onClick: function () { setRelayOpen(false); } }, t.close),
            h(UiButton, {
              primary: true,
              disabled: busy,
              onClick: function () {
                runAction(
                  {
                    action: 'relay',
                    enabled: relayEnabled,
                    url: relayUrl.trim() || null,
                    token: relayToken.trim() ? relayToken.trim() : undefined,
                  },
                  function () { setRelayOpen(false); }
                );
              },
            }, t.save)
          ),
        },
          h('div', { style: { display: 'flex', alignItems: 'center', justifyContent: 'space-between' } },
            h('span', { className: 'dnl-label' }, t.relayEnableLabel),
            h(UiSwitch, { checked: relayEnabled, label: t.relayEnableLabel, onChange: setRelayEnabled })
          ),
          h('div', { className: 'dnl-field' },
            h('label', { className: 'dnl-label' }, t.relayUrlLabel),
            h(UiInput, { value: relayUrl, placeholder: 'https://relay.example.com', onChange: setRelayUrl })
          ),
          h('div', { className: 'dnl-field' },
            h('label', { className: 'dnl-label' }, t.relayTokenLabel),
            h(UiInput, { value: relayToken, type: 'password', placeholder: '', onChange: setRelayToken })
          )
        )
      );
    }

    // ── Cordis Client Plugin Registration ────────────────────────────────────

    exports.name = PANEL_KEY;
    exports.inject = ['slots', 'layout'];
    exports.apply = function apply(ctx) {
      if (!ctx || !ctx.slots) return;

      var FooterAction = createFooterAction(ctx);
      ctx.slots.inject('sidebar.footer.action', function () {
        return ctx.slots.register(
          {
            name: 'sidebar.footer.action',
            id: 'dsh-nsh-link-entry',
            order: 40,
          },
          FooterAction
        );
      });

      ctx.slots.inject('main', function () {
        return ctx.slots.register(
          {
            name: 'main',
            key: PANEL_KEY,
          },
          DevicesPage
        );
      });
    };

    return module.exports;
  }

  if (root && root.__ModuleLoader__ && typeof root.__ModuleLoader__.load === 'function') {
    root.__ModuleLoader__.load({
      id: 'dsh-nsh-link',
      factory: factory,
    });
  } else if (typeof module !== 'undefined' && module.exports) {
    module.exports = { id: 'dsh-nsh-link', factory: factory };
  }
})(typeof window !== 'undefined' ? window : globalThis);
