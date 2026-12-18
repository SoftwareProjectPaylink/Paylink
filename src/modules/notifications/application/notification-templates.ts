export type NotificationLanguage = 'ar' | 'en';

export function paymentTemplate(
  state: 'Completed' | 'Failed' | 'Rejected' | 'Pending' | 'Unknown' | 'Refunded',
  reference: string,
  language: NotificationLanguage = 'ar',
  details?: { amount: string; biller: string; reason?: string },
): string {
  const suffix = details && state === 'Rejected'
    ? (details.reason ? ' ' + details.reason : '')
    : details && state !== 'Pending' && state !== 'Unknown'
      ? ' ' + details.biller + ' / ' + details.amount + ' EGP' + (details.reason ? ' / ' + details.reason : '')
      : '';
  if (language === 'en') {
    const templates = {
      Completed: `Payment ${reference} completed successfully.`,
      Failed: `Payment ${reference} failed. The held amount will be refunded.`,
      Rejected: `Payment ${reference} was rejected.`,
      Pending: `Payment ${reference} is being processed.`,
      Unknown: `Payment ${reference} is processing; please wait for confirmation.`,
      Refunded: `Payment ${reference} was refunded.`,
    };
    return templates[state] + suffix;
  }
  const templates = {
    Completed: `تمت عملية الدفع ${reference} بنجاح.`,
    Failed: `فشلت عملية الدفع ${reference}. سيتم استرداد المبلغ المحجوز.`,
    Rejected: `تم رفض عملية الدفع ${reference}.`,
    Pending: `عملية الدفع ${reference} قيد المعالجة.`,
    Unknown: `عملية الدفع ${reference} قيد المعالجة؛ يرجى انتظار التأكيد.`,
    Refunded: `تم استرداد مبلغ عملية الدفع ${reference}.`,
  };
  return templates[state] + suffix;
}

export function agentConfirmationTemplate(code: string, expiresAt: Date, language: NotificationLanguage = 'ar'): string {
  if (language === 'en') {
    return `PayLink agent confirmation code: ${code}. Expires at ${expiresAt.toISOString()}.`;
  }
  return `رمز تأكيد وكيل PayLink هو ${code}. ينتهي في ${expiresAt.toISOString()}.`;
}
