import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';

/// Runs [action] once the framework is out of the build phase.
///
/// Every controller in this app flips `loading` to true *synchronously*,
/// before its first `await` — that is what makes the spinner appear the
/// instant a fetch starts. Calling one from `initState`, or from a `Get.put`
/// in a field initializer, runs that assignment **inside** the build phase,
/// which marks any listening `Obx` dirty while the framework is already
/// building. Flutter refuses:
///
/// > This Obx widget cannot be marked as needing to build because the
/// > framework is already in the process of building widgets.
///
/// The exception then aborts the rest of that subtree's build, so the symptom
/// is not a red error box but a **black screen** — nothing got painted.
///
/// Outside a build there is nothing to defer, so the call runs immediately and
/// the very first frame already shows the loading state. Controllers should
/// prefer GetX's own `onReady` (which is a post-frame callback); this is for
/// the widget side, where no such hook exists.
void afterBuild(VoidCallback action) {
  final phase = SchedulerBinding.instance.schedulerPhase;
  final midBuild = phase == SchedulerPhase.persistentCallbacks ||
      phase == SchedulerPhase.midFrameMicrotasks;

  if (midBuild) {
    WidgetsBinding.instance.addPostFrameCallback((_) => action());
  } else {
    action();
  }
}
