// IST-based greeting helper. Same time bands as the web frontend
// (frontend/src/lib/greeting.ts) so the message the employee sees
// on the app matches what they see on web.
//
//   05:00 - 11:59  Good morning
//   12:00 - 16:59  Good afternoon
//   17:00 - 20:59  Good evening
//   21:00 - 04:59  Hello (catchall — kitchen evening staff often
//                  check out around 11 PM-12 AM)

class Greeting {
  final String emoji;
  final String headline;
  final String subtitle;

  const Greeting({
    required this.emoji,
    required this.headline,
    required this.subtitle,
  });
}

int _istHour() {
  // IST = UTC + 5:30. DateTime.now() is the device local time which on
  // Android is whatever the user has set. We want IST specifically so
  // the greeting tracks the user's actual day even if they're testing
  // from another timezone.
  final nowUtc = DateTime.now().toUtc();
  final totalMin = nowUtc.hour * 60 + nowUtc.minute + 5 * 60 + 30;
  return ((totalMin ~/ 60) % 24);
}

String _timeOfDay() {
  final h = _istHour();
  if (h >= 5 && h < 12) return 'morning';
  if (h >= 12 && h < 17) return 'afternoon';
  if (h >= 17 && h < 21) return 'evening';
  return 'hello';
}

String _firstName(String? name) {
  final n = (name ?? '').trim();
  if (n.isEmpty) return 'there';
  return n.split(RegExp(r'\s+')).first;
}

Greeting checkInGreeting(String? name) {
  final first = _firstName(name);
  switch (_timeOfDay()) {
    case 'morning':
      return Greeting(
        emoji: '🌅',
        headline: 'Good morning, $first!',
        subtitle: 'Have a great shift today.',
      );
    case 'afternoon':
      return Greeting(
        emoji: '☀️',
        headline: 'Good afternoon, $first!',
        subtitle: 'Hope your shift goes well.',
      );
    case 'evening':
      return Greeting(
        emoji: '🌆',
        headline: 'Good evening, $first!',
        subtitle: 'Have a smooth shift.',
      );
    default:
      return Greeting(
        emoji: '👋',
        headline: 'Hello, $first!',
        subtitle: 'Have a good shift.',
      );
  }
}

Greeting checkOutGreeting(String? name) {
  final first = _firstName(name);
  switch (_timeOfDay()) {
    case 'morning':
    case 'afternoon':
      return Greeting(
        emoji: '👋',
        headline: 'Goodbye, $first!',
        subtitle: "Thank you for today's work.",
      );
    case 'evening':
      return Greeting(
        emoji: '🌙',
        headline: 'Goodbye, $first!',
        subtitle: 'Have a restful evening — thank you for today.',
      );
    default:
      return Greeting(
        emoji: '🌙',
        headline: 'Goodbye, $first!',
        subtitle: 'Get some rest — thank you for today.',
      );
  }
}
