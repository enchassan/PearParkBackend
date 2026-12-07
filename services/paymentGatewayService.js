// Pluggable JazzCash / EasyPaisa Merchant Gateway Adapter
// Currently runs in Sandbox Simulation Mode. Replace authorizeWalletPayment()
// and disburseEscrowPayout() internals with live Merchant REST calls for production.

const PK_WALLET_REGEX = /^(?:\+92|0)3\d{9}$/;

export const authorizeWalletPayment = async ({
  gateway_provider,
  wallet_number,
  mpin,
  amount_pkr,
}) => {
  if (!['JazzCash', 'EasyPaisa'].includes(gateway_provider)) {
    const err = new Error(
      'Unsupported payment gateway. Choose JazzCash or EasyPaisa.',
    );
    err.statusCode = 400;
    throw err;
  }

  const cleanWallet = String(wallet_number || '').replace(/[\s-]/g, '');
  if (!PK_WALLET_REGEX.test(cleanWallet)) {
    const err = new Error(
      'Invalid mobile wallet number. Use Pakistani format (e.g. 03001234567).',
    );
    err.statusCode = 400;
    throw err;
  }

  const cleanPin = String(mpin || '').trim();
  if (!/^\d{4,5}$/.test(cleanPin)) {
    const err = new Error('Please enter a valid 4 or 5-digit Account M-PIN.');
    err.statusCode = 400;
    throw err;
  }

  // Simulated Gateway Exception 1 (Phase-1 Table 5: Insufficient Balance)
  if (cleanPin === '0000') {
    const err = new Error('Transaction Failed: Insufficient Balance.');
    err.statusCode = 402;
    throw err;
  }

  // Simulated Gateway Exception 2 (Phase-1 Table 5: Gateway Timeout / Busy)
  if (cleanPin === '9999') {
    const err = new Error('Payment server busy. Retrying transaction...');
    err.statusCode = 503;
    throw err;
  }

  const prefix = gateway_provider === 'JazzCash' ? 'JC' : 'EP';
  const rand = Math.floor(100000 + Math.random() * 900000);
  const transaction_id = `${prefix}-${Date.now().toString().slice(-6)}-${rand}`;

  return {
    authorized: true,
    gateway_provider,
    wallet_number: cleanWallet,
    transaction_id,
    amount_pkr: Number(amount_pkr),
    mode: 'SANDBOX_SIMULATED',
  };
};

export const disburseEscrowPayout = async ({
  transaction_id,
  gateway_provider,
  amount_pkr,
}) => {
  const platform_commission_fee = Math.round(Number(amount_pkr) * 0.1);
  const host_net_earnings = Math.max(
    0,
    Number(amount_pkr) - platform_commission_fee,
  );

  return {
    settled: true,
    transaction_id,
    gateway_provider,
    platform_commission_fee,
    host_net_earnings,
    settled_at: new Date(),
  };
};
