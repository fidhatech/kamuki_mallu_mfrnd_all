/// Admins price calls and chat per block of N seconds (a minute unless they
/// chose otherwise), and each block is charged as it starts. These turn a
/// block length into the words the app shows next to a price.
library;

/// 60 → "min", 10 → "10 sec", 3600 → "hr", 300 → "5 min" — for "5 coins / min".
String perBlock(int seconds) {
  if (seconds % 3600 == 0) return seconds == 3600 ? 'hr' : '${seconds ~/ 3600} hr';
  if (seconds % 60 == 0) return seconds == 60 ? 'min' : '${seconds ~/ 60} min';
  return seconds == 1 ? 'sec' : '$seconds sec';
}

/// A span of billed time: 150 → "2 min 30 sec", 3600 → "1 hr", 40 → "40 sec".
String billedTime(int seconds) {
  final h = seconds ~/ 3600, m = (seconds % 3600) ~/ 60, s = seconds % 60;
  final parts = [if (h > 0) '$h hr', if (m > 0) '$m min', if (s > 0 || seconds == 0) '$s sec'];
  return parts.join(' ');
}

/// A subscription period, admin-set in days: 1 → "day", 7 → "week",
/// 14 → "2 weeks", 30 → "30 days", 365 → "year" — for "49 coins / week".
String periodName(int days) {
  if (days == 1) return 'day';
  if (days == 365) return 'year';
  if (days % 7 == 0 && days <= 28) return days == 7 ? 'week' : '${days ~/ 7} weeks';
  return '$days days';
}

/// "one week", "30 days", "one year" — how much access one payment buys.
String periodSpan(int days) {
  final name = periodName(days);
  return name.contains(' ') ? name : 'one $name';
}
