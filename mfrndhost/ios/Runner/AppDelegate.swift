import UIKit
import Flutter
import PushKit
import flutter_callkit_incoming

@main
@objc class AppDelegate: FlutterAppDelegate, PKPushRegistryDelegate {
  // Held for the app's lifetime: a released registry stops delivering VoIP pushes.
  private var voipRegistry: PKPushRegistry?

  override func application(
    _ application: UIApplication,
    didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?
  ) -> Bool {
    GeneratedPluginRegistrant.register(with: self)

    // PushKit is the only way iOS wakes a KILLED app for an incoming call (an FCM push never
    // does). The backend sends a VoIP push straight to APNs (push/providers/apns.js); it is
    // handed to CallKit below. Registered here, at launch, because a VoIP push that wakes the
    // app is delivered the moment the registry exists.
    let registry = PKPushRegistry(queue: DispatchQueue.main)
    registry.delegate = self
    registry.desiredPushTypes = [.voIP]
    voipRegistry = registry

    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  // The VoIP token, read by the app with FlutterCallkitIncoming.getDevicePushTokenVoIP() and
  // registered with the backend as platform "ios_voip" (see PushService.register).
  func pushRegistry(_ registry: PKPushRegistry, didUpdate credentials: PKPushCredentials, for type: PKPushType) {
    let token = credentials.token.map { String(format: "%02x", $0) }.joined()
    SwiftFlutterCallkitIncomingPlugin.sharedInstance?.setDevicePushTokenVoIP(token)
  }

  func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
    SwiftFlutterCallkitIncomingPlugin.sharedInstance?.setDevicePushTokenVoIP("")
  }

  // An incoming call. iOS terminates an app that receives a VoIP push and does not report a call
  // to CallKit — and stops delivering them after repeated misses — so EVERY push is reported,
  // even a late one: that one rings for a moment and times out on its own.
  //
  // Mirrors CallKitUi.showIncoming in Dart (same id, extra and options), so whichever of the
  // VoIP push, the FCM push or the socket ring gets there first, the others de-duplicate.
  func pushRegistry(
    _ registry: PKPushRegistry,
    didReceiveIncomingPushWith payload: PKPushPayload,
    for type: PKPushType,
    completion: @escaping () -> Void
  ) {
    guard type == .voIP else {
      completion()
      return
    }
    let p = payload.dictionaryPayload
    let callId = p["callId"] as? String ?? ""
    let callerName = p["callerName"] as? String ?? "Someone"
    let isVideo = (p["callType"] as? String) == "video"
    let expiresAt = (p["expiresAt"] as? NSNumber)?.doubleValue ?? 0
    let nowMs = Date().timeIntervalSince1970 * 1000
    let ringsForMs = max(1000, Int(expiresAt - nowMs))

    let args: [String: Any?] = [
      "id": p["id"] as? String ?? UUID().uuidString,
      "nameCaller": callerName,
      "appName": "M FRND HOST",
      "handle": isVideo ? "Video call" : "Audio call",
      "type": isVideo ? 1 : 0,
      "duration": expiresAt > 0 ? ringsForMs : 30000,
      "extra": [
        "callId": callId,
        "callerName": callerName,
        "callType": isVideo ? "video" : "audio",
      ] as NSDictionary,
      "ios": [
        "handleType": "generic",
        "supportsVideo": true,
        "maximumCallGroups": 1,
        "maximumCallsPerCallGroup": 1,
        "supportsDTMF": false,
        "supportsHolding": false,
        "supportsGrouping": false,
        "supportsUngrouping": false,
        "includesCallsInRecents": false,
        "ringtonePath": "system_ringtone_default",
      ] as [String: Any],
    ]
    guard let plugin = SwiftFlutterCallkitIncomingPlugin.sharedInstance else {
      completion()
      return
    }
    plugin.showCallkitIncoming(flutter_callkit_incoming.Data(args: args), fromPushKit: true) {
      completion()
    }
  }
}
