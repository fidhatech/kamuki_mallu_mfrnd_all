import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../motion/count_up.dart';
import '../theme/app_colors.dart';
import '../theme/app_text_styles.dart';
import 'signal_waves.dart';

/// The coin: a struck gold disc with a raised rim and the brand's heart
/// pressed into its face. Every place the app shows coins — a balance, a
/// price, a pack — uses this one mark, so gold always means "coins" and
/// nothing else does.
class Coin extends StatelessWidget {
  const Coin({super.key, this.size = 20});

  final double size;

  @override
  Widget build(BuildContext context) {
    final rim = (size * 0.09).clamp(1.0, 4.0);
    return Container(
      width: size,
      height: size,
      decoration: BoxDecoration(
        shape: BoxShape.circle,
        gradient: AppColors.goldGradient,
        boxShadow: size >= 28
            ? [BoxShadow(color: AppColors.gold.withValues(alpha: 0.45), blurRadius: size * 0.4, offset: Offset(0, size * 0.08))]
            : null,
      ),
      padding: EdgeInsets.all(rim),
      child: DecoratedBox(
        // The inner face sits a step lower than the rim: light from the other
        // side, so the edge reads as raised.
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          gradient: const LinearGradient(
            begin: Alignment.bottomRight,
            end: Alignment.topLeft,
            colors: [Color(0xFFFFE08A), Color(0xFFE9A21C)],
          ),
          border: Border.all(color: AppColors.goldDeep.withValues(alpha: 0.35), width: rim * 0.5),
        ),
        child: Center(
          child: Icon(Icons.favorite_rounded, size: size * 0.46, color: AppColors.goldDeep.withValues(alpha: 0.85)),
        ),
      ),
    );
  }
}

/// A number set in gold, cut from the gradient rather than painted flat, so
/// it reads as metal. [count] animates it up (and to each new value).
class GoldFigure extends StatelessWidget {
  const GoldFigure(this.value, {super.key, required this.style, this.count = false});

  final int value;
  final TextStyle style;
  final bool count;

  static final _fmt = NumberFormat.decimalPattern('en_IN');

  @override
  Widget build(BuildContext context) {
    final text = style.copyWith(color: Colors.white);
    return ShaderMask(
      blendMode: BlendMode.srcIn,
      shaderCallback: (r) => const LinearGradient(
        begin: Alignment.topCenter,
        end: Alignment.bottomCenter,
        colors: [Color(0xFFFFF0C2), Color(0xFFF7BF3A), Color(0xFFD99414)],
        stops: [0, 0.55, 1],
      ).createShader(r),
      child: count ? CountUp(value: value, style: text) : Text(_fmt.format(value), style: text),
    );
  }
}

/// A coin and an amount inline — "🪙 1,200" — for prices and small balances.
class CoinAmount extends StatelessWidget {
  const CoinAmount(this.value, {super.key, this.size = 15, this.color, this.suffix});

  final int value;
  final double size;
  final Color? color;
  final String? suffix;

  static final _fmt = NumberFormat.decimalPattern('en_IN');

  @override
  Widget build(BuildContext context) => Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Coin(size: size),
          SizedBox(width: size * 0.3),
          Flexible(
            child: Text(
              '${_fmt.format(value)}${suffix ?? ''}',
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: AppTextStyles.figure.copyWith(fontSize: size * 0.85, fontWeight: FontWeight.w600, color: color ?? AppColors.textPrimary),
            ),
          ),
        ],
      );
}

/// The balance hero every money screen shares: logo ink with a green glow and
/// the logo's call waves in one corner, and a single light sweep across it
/// when it appears — the glint on a coin. Stays dark in both themes; money is
/// the one surface that always reads as a vault.
class VaultCard extends StatefulWidget {
  const VaultCard({super.key, required this.child, this.padding = const EdgeInsets.all(22), this.onTap});

  final Widget child;
  final EdgeInsets padding;
  final VoidCallback? onTap;

  @override
  State<VaultCard> createState() => _VaultCardState();
}

class _VaultCardState extends State<VaultCard> with SingleTickerProviderStateMixin {
  late final AnimationController _sheen = AnimationController(vsync: this, duration: const Duration(milliseconds: 1400));
  bool _down = false;

  @override
  void didChangeDependencies() {
    super.didChangeDependencies();
    if (!MediaQuery.of(context).disableAnimations && _sheen.status == AnimationStatus.dismissed) {
      Future.delayed(const Duration(milliseconds: 350), () {
        if (mounted) _sheen.forward();
      });
    }
  }

  @override
  void dispose() {
    _sheen.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final card = Container(
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(28),
        color: AppColors.ink,
        gradient: const RadialGradient(
          center: Alignment(1.1, -1.3),
          radius: 1.5,
          colors: [Color(0xFF0F4A2E), Color(0xFF13201A), AppColors.ink],
          stops: [0, 0.5, 1],
        ),
        border: Border.all(color: AppColors.brand.withValues(alpha: 0.16)),
        boxShadow: [
          BoxShadow(
            color: (AppColors.dark ? Colors.black : const Color(0xFF0B3B24)).withValues(alpha: AppColors.dark ? 0.5 : 0.22),
            blurRadius: 30,
            offset: const Offset(0, 14),
          ),
        ],
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(28),
        child: Stack(
          children: [
            const Positioned.fill(child: SignalWaves()),
            Padding(padding: widget.padding, child: widget.child),
            Positioned.fill(
              child: IgnorePointer(
                child: AnimatedBuilder(
                  animation: _sheen,
                  builder: (_, __) {
                    final v = Curves.easeInOut.transform(_sheen.value);
                    if (v == 0 || v == 1) return const SizedBox.shrink();
                    return DecoratedBox(
                      decoration: BoxDecoration(
                        gradient: LinearGradient(
                          begin: Alignment(-3 + 5 * v, -1),
                          end: Alignment(-2 + 5 * v, 1),
                          colors: [
                            Colors.transparent,
                            AppColors.goldLight.withValues(alpha: 0.16),
                            Colors.transparent,
                          ],
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
          ],
        ),
      ),
    );
    if (widget.onTap == null) return card;
    return GestureDetector(
      onTap: widget.onTap,
      onTapDown: (_) => setState(() => _down = true),
      onTapUp: (_) => setState(() => _down = false),
      onTapCancel: () => setState(() => _down = false),
      child: AnimatedScale(scale: _down ? 0.98 : 1, duration: const Duration(milliseconds: 140), child: card),
    );
  }
}

/// The button that moves coins out as money — Withdraw. Gold, because it's
/// the coins themselves going somewhere; everything else you press is green.
class GoldButton extends StatefulWidget {
  const GoldButton({super.key, required this.label, required this.icon, required this.onTap});

  final String label;
  final IconData icon;
  final VoidCallback onTap;

  @override
  State<GoldButton> createState() => _GoldButtonState();
}

class _GoldButtonState extends State<GoldButton> {
  bool _down = false;
  static const _ink = Color(0xFF3D2600);

  @override
  Widget build(BuildContext context) => Semantics(
        button: true,
        label: widget.label,
        excludeSemantics: true,
        child: GestureDetector(
          onTap: widget.onTap,
          onTapDown: (_) => setState(() => _down = true),
          onTapUp: (_) => setState(() => _down = false),
          onTapCancel: () => setState(() => _down = false),
          child: AnimatedScale(
            scale: _down ? 0.97 : 1,
            duration: const Duration(milliseconds: 120),
            child: Container(
              height: 52,
              decoration: BoxDecoration(
                gradient: AppColors.goldGradient,
                borderRadius: BorderRadius.circular(16),
                boxShadow: [BoxShadow(color: AppColors.gold.withValues(alpha: 0.32), blurRadius: 16, offset: const Offset(0, 6))],
              ),
              alignment: Alignment.center,
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(widget.icon, size: 18, color: _ink),
                  const SizedBox(width: 8),
                  Text(widget.label, style: AppTextStyles.button.copyWith(color: _ink)),
                ],
              ),
            ),
          ),
        ),
      );
}
