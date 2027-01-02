# Connectors

Adapted from the MIT-licensed DSH 0.4.0-rc.1 npm packages [@deepseek-ai/dsh-client-ui-connectors](https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/experimental/client-ui-connectors) and [@deepseek-ai/dsh-client-ui-connector-account](https://github.com/deepseek-ai/deepseek-harness/tree/a27af8b2726eccfcbdbffc1c79b5100248bb81bc/packages/client/ui-connector-account).

The connector order, names, descriptions, icons and bilingual previews come from the official connector client. The connected Host supplies bundle state, account actions and confirmation copy. See [LICENSE](LICENSE) for the upstream notice.

The library tab and its plugins.library.page slot own the account and MCP views. App and terminal share the server manager. Disabling the package disposes the views and account watches on the current device.
