# Timeline

Adapted from the MIT-licensed [DSH timeline client](https://github.com/deepseek-ai/deepseek-harness/tree/361c7c02f1cdfd9afb63042cbbdf7f909d127754/packages/experimental/timeline). See [LICENSE](LICENSE). The host supplies the task tree and reports through the DSH session snapshot.

The App contributes a status item through `app.composer.status` and a section in session progress. The terminal also provides task editing and reports in its side panel. Availability follows the active device's plugin inventory. Historical usage stays in the session record.
