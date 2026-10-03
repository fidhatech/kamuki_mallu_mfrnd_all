import 'package:flutter_test/flutter_test.dart';
import 'package:fidha_dating_app/data/models/withdrawal_model.dart';

void main() {
  group('withdrawalStatusFrom', () {
    test('parses every live backend status', () {
      expect(withdrawalStatusFrom('pending'), WithdrawalStatus.pending);
      expect(withdrawalStatusFrom('processing'), WithdrawalStatus.processing);
      expect(withdrawalStatusFrom('paid'), WithdrawalStatus.paid);
      expect(withdrawalStatusFrom('rejected'), WithdrawalStatus.rejected);
      expect(withdrawalStatusFrom('failed'), WithdrawalStatus.failed);
      expect(withdrawalStatusFrom('cancelled'), WithdrawalStatus.cancelled);
    });

    test('no longer parses approved as a distinct state', () {
      expect(withdrawalStatusFrom('approved'), WithdrawalStatus.unknown);
    });

    test('falls back to unknown for null/unrecognized input', () {
      expect(withdrawalStatusFrom(null), WithdrawalStatus.unknown);
      expect(withdrawalStatusFrom('bogus'), WithdrawalStatus.unknown);
    });
  });

  group('WithdrawalRequest.isTerminal', () {
    WithdrawalRequest withStatus(WithdrawalStatus status) => WithdrawalRequest(
          id: '1',
          credits: 100,
          amountMinor: 10000,
          currency: 'INR',
          status: status,
        );

    test('paid, rejected, failed and cancelled are terminal', () {
      expect(withStatus(WithdrawalStatus.paid).isTerminal, isTrue);
      expect(withStatus(WithdrawalStatus.rejected).isTerminal, isTrue);
      expect(withStatus(WithdrawalStatus.failed).isTerminal, isTrue);
      expect(withStatus(WithdrawalStatus.cancelled).isTerminal, isTrue);
    });

    test('pending and processing are not terminal', () {
      expect(withStatus(WithdrawalStatus.pending).isTerminal, isFalse);
      expect(withStatus(WithdrawalStatus.processing).isTerminal, isFalse);
    });
  });
}
