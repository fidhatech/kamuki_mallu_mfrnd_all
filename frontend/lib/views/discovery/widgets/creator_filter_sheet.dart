import 'package:flutter/material.dart';

import '../../../core/theme/app_colors.dart';
import '../../../core/theme/app_text_styles.dart';
import '../../../core/widgets/gradient_button.dart';
import '../../../data/repositories/creator_repository.dart';

/// The discovery filter sheet.
///
/// Everything here maps one-to-one onto a query parameter the API actually
/// supports — there is no client-side filtering, because a filtered page and a
/// cursor have to agree or pagination silently skips rows.
class CreatorFilterSheet extends StatefulWidget {
  const CreatorFilterSheet({super.key, required this.initial});

  final CreatorFilters initial;

  static Future<CreatorFilters?> show(
    BuildContext context,
    CreatorFilters initial,
  ) =>
      showModalBottomSheet<CreatorFilters>(
        context: context,
        isScrollControlled: true,
        backgroundColor: Colors.transparent,
        builder: (_) => CreatorFilterSheet(initial: initial),
      );

  @override
  State<CreatorFilterSheet> createState() => _CreatorFilterSheetState();
}

class _CreatorFilterSheetState extends State<CreatorFilterSheet> {
  late CreatorFilters _filters = widget.initial;

  static const _languages = [
    'english',
    'hindi',
    'malayalam',
    'tamil',
    'telugu',
    'kannada',
  ];
  static const _categories = ['music', 'talk', 'gaming', 'wellness', 'comedy'];

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: EdgeInsets.only(
        left: 20,
        right: 20,
        top: 10,
        bottom: MediaQuery.of(context).viewInsets.bottom + 24,
      ),
      decoration: const BoxDecoration(
        color: AppColors.surface,
        borderRadius: BorderRadius.vertical(top: Radius.circular(28)),
      ),
      child: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Center(
              child: Container(
                height: 4,
                width: 44,
                margin: const EdgeInsets.only(bottom: 18),
                decoration: BoxDecoration(
                  color: AppColors.fieldBorder,
                  borderRadius: BorderRadius.circular(4),
                ),
              ),
            ),
            Row(
              children: [
                Expanded(child: Text('Filters', style: AppTextStyles.heading)),
                TextButton(
                  onPressed: () =>
                      setState(() => _filters = const CreatorFilters()),
                  child: const Text('Reset'),
                ),
              ],
            ),
            const SizedBox(height: 8),
            _Label('Sort by'),
            Wrap(
              spacing: 8,
              children: [
                _chip(
                    'Popular',
                    _filters.sort == 'popular',
                    () => setState(
                        () => _filters = _filters.copyWith(sort: 'popular'))),
                _chip(
                    'Newest',
                    _filters.sort == 'new',
                    () => setState(
                        () => _filters = _filters.copyWith(sort: 'new'))),
                _chip(
                    'Lowest price',
                    _filters.sort == 'price',
                    () => setState(
                        () => _filters = _filters.copyWith(sort: 'price'))),
              ],
            ),
            const SizedBox(height: 20),
            // The sheet's own background is a coloured Container, which would
            // swallow these switches' splashes — so they get a Material of
            // their own.
            Material(
              color: AppColors.surface,
              child: Column(children: [
                SwitchListTile.adaptive(
                  contentPadding: EdgeInsets.zero,
                  activeColor: AppColors.rose,
                  value: _filters.onlineOnly,
                  onChanged: (v) => setState(
                      () => _filters = _filters.copyWith(onlineOnly: v)),
                  title: const Text('Online now',
                      style: TextStyle(fontWeight: FontWeight.w700)),
                  subtitle: Text(
                    'Presence changes constantly and is never pushed — the list is a snapshot.',
                    style: AppTextStyles.caption,
                  ),
                ),
                SwitchListTile.adaptive(
                  contentPadding: EdgeInsets.zero,
                  activeColor: AppColors.rose,
                  value: _filters.hasContent,
                  onChanged: (v) => setState(
                      () => _filters = _filters.copyWith(hasContent: v)),
                  title: const Text('Has posts',
                      style: TextStyle(fontWeight: FontWeight.w700)),
                ),
              ]),
            ),
            const SizedBox(height: 12),
            _Label('Language'),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: _languages
                  .map((l) => _chip(
                        _titleCase(l),
                        _filters.language == l,
                        () => setState(() => _filters = _filters.copyWith(
                            language: _filters.language == l ? null : l)),
                      ))
                  .toList(),
            ),
            const SizedBox(height: 20),
            _Label('Category'),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: _categories
                  .map((c) => _chip(
                        _titleCase(c),
                        _filters.category == c,
                        () => setState(() => _filters = _filters.copyWith(
                            category: _filters.category == c ? null : c)),
                      ))
                  .toList(),
            ),
            const SizedBox(height: 20),
            _Label('Max audio rate'),
            Row(
              children: [
                Expanded(
                  child: Slider(
                    activeColor: AppColors.rose,
                    min: 0,
                    max: 100,
                    divisions: 20,
                    value: (_filters.maxAudioRate ?? 100).toDouble(),
                    label: _filters.maxAudioRate == null
                        ? 'Any'
                        : '${_filters.maxAudioRate}',
                    onChanged: (v) => setState(() {
                      _filters = _filters.copyWith(
                        maxAudioRate: v >= 100 ? null : v.round(),
                      );
                    }),
                  ),
                ),
                SizedBox(
                  width: 64,
                  child: Text(
                    _filters.maxAudioRate == null
                        ? 'Any'
                        : '${_filters.maxAudioRate}/min',
                    style: AppTextStyles.label,
                  ),
                ),
              ],
            ),
            const SizedBox(height: 12),
            GradientButton(
              label: 'Show creators',
              onPressed: () => Navigator.of(context).pop(_filters),
            ),
          ],
        ),
      ),
    );
  }

  Widget _chip(String label, bool selected, VoidCallback onTap) =>
      GestureDetector(
        onTap: onTap,
        child: Container(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 9),
          decoration: BoxDecoration(
            color: selected ? AppColors.rose : AppColors.field,
            borderRadius: BorderRadius.circular(14),
          ),
          child: Text(
            label,
            style: TextStyle(
              color: selected ? Colors.white : AppColors.textPrimary,
              fontWeight: FontWeight.w700,
              fontSize: 13,
            ),
          ),
        ),
      );

  String _titleCase(String value) =>
      value.isEmpty ? value : value[0].toUpperCase() + value.substring(1);
}

class _Label extends StatelessWidget {
  const _Label(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
        padding: const EdgeInsets.only(bottom: 10),
        child: Text(text, style: AppTextStyles.label.copyWith(fontSize: 14)),
      );
}
