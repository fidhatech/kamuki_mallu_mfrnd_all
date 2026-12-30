# Razorpay checkout (from Razorpay's Android integration guide).
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes JavascriptInterface
-keepattributes *Annotation*
-dontwarn com.razorpay.**
-keep class com.razorpay.** {*;}
-optimizations !method/inlining/*
-keepclasseswithmembers class * {
    public void onPayment*(...);
}

# flutter_webrtc: native code calls back into these classes by name.
-keep class org.webrtc.** { *; }
-dontwarn org.webrtc.**
-keep class com.cloudwebrtc.webrtc.** { *; }

# Google Play Core is referenced by Flutter's deferred-components code but not shipped.
-dontwarn com.google.android.play.core.**

# flutter_callkit_incoming and flutter_local_notifications serialise their payloads with Gson;
# R8 renaming those classes breaks call/notification data after a restart.
-keep class com.hiennv.flutter_callkit_incoming.** { *; }
-keep class com.dexterous.** { *; }
-keepattributes Signature
-keep class * extends com.google.gson.reflect.TypeToken
-keep class com.google.gson.reflect.TypeToken { *; }
