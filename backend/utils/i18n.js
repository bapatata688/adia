/**
 * ============================================
 * BACKEND I18N & CALENDAR DATE VALIDATION
 * ============================================
 * Default language is 'es' for backward compatibility.
 * Supports request-scoped 'en' when explicitly requested via
 * ?lang=en, req.body.language === 'en', or Accept-Language: en*.
 */

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const TRANSLATIONS = {
  es: {
    common: {
      yes: 'Sí',
      no: 'No'
    },
    server: {
      corsNotAllowed: 'Origen no permitido por CORS',
      accessDenied: 'Acceso denegado',
      routeNotFound: 'Ruta no encontrada',
      foreignKeyConstraint: 'No se puede eliminar: elemento usado en otros registros',
      duplicateRecord: 'Registro duplicado',
      validationError: 'Error de validación',
      internalError: 'Error interno del servidor'
    },
    auth: {
      noToken: 'Token de autenticación requerido',
      tokenExpired: 'Token expirado',
      invalidToken: 'Token inválido',
      invalidTokenType: 'Tipo de token inválido',
      userNotFound: 'Usuario no encontrado',
      accountDisabled: 'Cuenta desactivada',
      accountDisabledAdmin: 'Cuenta desactivada. Contacta al administrador.',
      trialExpired: 'Período de prueba expirado',
      loginRateLimit: 'Demasiados intentos. Intenta de nuevo en {{waitTime}} minutos.',
      invalidResourceTable: 'Recurso no permitido',
      invalidResourceId: 'ID de recurso inválido',
      resourceNotFound: 'Recurso no encontrado',
      forbidden: 'No tienes permiso para acceder a este recurso',
      registerRequiredFields: 'Email, contraseña y nombre del negocio son requeridos',
      invalidEmail: 'Formato de email inválido',
      passwordMinLength: 'La contraseña debe tener al menos 8 caracteres',
      passwordMaxLength: 'La contraseña no debe exceder 128 caracteres',
      businessNameMinLength: 'El nombre del negocio debe tener al menos 2 caracteres',
      businessNameMaxLength: 'El nombre del negocio no debe exceder 255 caracteres',
      emailMaxLength: 'El email no debe exceder 255 caracteres',
      emailAlreadyRegistered: 'Este email ya está registrado',
      registerSuccess: 'Usuario registrado exitosamente',
      registerError: 'Error al registrar usuario',
      loginRequiredFields: 'Email y contraseña son requeridos',
      invalidCredentials: 'Email o contraseña incorrectos',
      loginSuccess: 'Inicio de sesión exitoso',
      loginError: 'Error al iniciar sesión',
      logoutSuccess: 'Sesión cerrada exitosamente',
      logoutError: 'Error al cerrar sesión',
      refreshTokenRequired: 'Refresh token requerido',
      invalidRefreshToken: 'Refresh token inválido o expirado',
      invalidUser: 'Usuario no válido',
      refreshError: 'Error al refrescar token',
      rememberTokenRequired: 'Remember token requerido',
      invalidOrExpiredToken: 'Token inválido o expirado',
      sessionRestored: 'Sesión restaurada',
      restoreSessionError: 'Error al restaurar sesión',
      getUserError: 'Error al obtener información del usuario',
      updateProfileNoFields: 'Debe proporcionar al menos un campo para actualizar',
      currentPasswordRequired: 'Debe proporcionar la contraseña actual para cambiarla',
      newPasswordMinLength: 'La nueva contraseña debe tener al menos 8 caracteres',
      incorrectCurrentPassword: 'Contraseña actual incorrecta',
      updateProfileSuccess: 'Perfil actualizado exitosamente',
      updateProfileError: 'Error al actualizar perfil',
      emailRequired: 'Email requerido',
      forgotPasswordAccepted: 'Si el email existe, recibirás instrucciones para resetear tu contraseña',
      processRequestError: 'Error al procesar solicitud',
      resetPasswordRequired: 'Token y nueva contraseña son requeridos',
      passwordUpdatedSuccess: 'Contraseña actualizada exitosamente',
      resetPasswordError: 'Error al resetear contraseña'
    },
    rateLimit: {
      default: 'Demasiadas solicitudes. Por favor, intenta de nuevo más tarde.',
      globalApi: 'Demasiadas solicitudes desde esta IP. Intenta de nuevo en un momento.',
      authIp: 'Demasiados intentos de autenticación desde esta IP. Intenta más tarde.',
      authSensitiveIp: 'Demasiadas solicitudes de recuperación o renovación. Intenta más tarde.',
      tenantApi: 'Límite de solicitudes de API alcanzado. Intenta de nuevo en unos segundos.',
      copilotChatBurst: 'Has enviado demasiadas consultas seguidas al Copilot. Espera un minuto.',
      copilotChatDaily: 'Alcanzaste el límite diario de consultas al Copilot. Intenta mañana.',
      copilotSync: 'Has sincronizado el perfil demasiadas veces. Espera un minuto.',
      copilotProfile: 'Demasiadas solicitudes de perfil. Intenta de nuevo en unos segundos.'
    },
    products: {
      statsError: 'Error al obtener estadísticas',
      listError: 'Error al obtener productos',
      invalidId: 'ID de producto inválido',
      notFound: 'Producto no encontrado',
      getError: 'Error al obtener producto',
      nameRequired: 'El nombre del producto es requerido',
      priceRequiredValid: 'El precio es requerido y debe ser un número mayor o igual a 0',
      createSuccess: 'Producto creado exitosamente',
      duplicate: 'Ya existe un producto similar',
      createError: 'Error al crear producto',
      nameEmpty: 'El nombre del producto no puede estar vacío',
      nameMaxLength: 'El nombre del producto no debe exceder 150 caracteres',
      priceValid: 'El precio debe ser un número mayor o igual a 0',
      noUpdateFields: 'No se proporcionaron campos para actualizar',
      updateSuccess: 'Producto actualizado exitosamente',
      updateError: 'Error al actualizar producto',
      deleteSuccess: 'Producto eliminado exitosamente',
      deleteInUse: 'No se puede eliminar: el producto está siendo usado en pedidos',
      deleteError: 'Error al eliminar producto'
    },
    openDays: {
      invalidStartDate: 'Formato de start_date inválido (usar YYYY-MM-DD)',
      invalidEndDate: 'Formato de end_date inválido (usar YYYY-MM-DD)',
      invalidDate: 'Formato de fecha inválido (usar YYYY-MM-DD)',
      assumedOpenNote: 'Sin registro, asumido como abierto',
      isOpenBoolean: 'is_open debe ser true o false',
      markedOpen: 'Día marcado como abierto',
      markedClosed: 'Día marcado como cerrado',
      datesArrayRequired: 'Se requiere un array de fechas',
      datesBatchLimit: 'No se pueden actualizar más de 366 fechas en una sola solicitud',
      itemValidDate: 'Cada elemento debe tener una fecha válida (YYYY-MM-DD)',
      itemBooleanIsOpen: 'Cada elemento debe tener is_open booleano (true o false)',
      batchUpdated: '{{count}} días actualizados',
      notFound: 'Registro no encontrado',
      deleted: 'Registro eliminado'
    },
    orders: {
      itemsRequired: 'Debe incluir al menos un ítem en el pedido',
      itemValidProductId: 'Cada ítem debe tener un product_id válido',
      itemPositiveQuantity: 'Cada ítem debe tener una cantidad entera positiva (>= 1)',
      itemQuantityMax: 'La cantidad de cada ítem excede el máximo permitido',
      deliveryCostNumber: 'El costo de envío debe ser un número válido no negativo',
      deliveryCostNonNegative: 'El costo de envío no puede ser negativo ni inválido',
      invalidDate: 'Formato de fecha inválido (usar YYYY-MM-DD)',
      invalidId: 'ID de pedido inválido',
      notFound: 'Pedido no encontrado',
      dayClosedCreate: 'No se pueden crear pedidos en un día cerrado',
      dayClosedUpdate: 'No se pueden guardar pedidos en un día cerrado',
      productNotFoundOrUnauthorized: 'Producto con ID {{productId}} no encontrado o no autorizado',
      createSuccess: 'Pedido creado exitosamente',
      updateSuccess: 'Pedido actualizado exitosamente',
      deleteSuccess: 'Pedido eliminado exitosamente'
    },
    reports: {
      invalidDate: 'Formato de fecha inválido (usar YYYY-MM-DD)',
      invalidStartDate: 'Formato de start_date inválido (usar YYYY-MM-DD)',
      invalidEndDate: 'Formato de end_date inválido (usar YYYY-MM-DD)',
      noOrdersForDate: 'No hay pedidos para esta fecha',
      csvHeaders: [
        'Fecha',
        'Pedido',
        'Producto',
        'Cantidad',
        'Precio Unit.',
        'Subtotal',
        'Entrega',
        'Costo Envío',
        'Total Pedido'
      ],
      csvSummaryTitle: 'RESUMEN DEL DÍA',
      csvTotalOrders: 'Total de pedidos:',
      csvTotalSales: 'Total de ventas:',
      csvFilenamePrefix: 'ventas'
    },
    copilot: {
      aiUnavailable: 'Servicio de IA temporalmente no disponible',
      aiRateLimit: 'Límite de solicitudes del servicio de IA alcanzado. Intenta de nuevo en un momento.',
      aiBudgetExceeded: 'Servicio de IA temporalmente no disponible por límite operativo',
      aiTimeout: 'El servicio de IA tardó demasiado en responder',
      aiInputTooLarge: 'La consulta o contexto excede el tamaño permitido',
      aiServiceError: 'Error al comunicarse con el servicio de IA',
      profileGetError: 'Error al obtener perfil del negocio',
      profileSaveError: 'Error al guardar perfil del negocio',
      syncFailed: 'No se pudo sincronizar la base vectorial',
      chatInvalidMessage: 'El mensaje debe tener entre 1 y 2000 caracteres',
      chatFailed: 'No se pudo procesar la consulta en ADIA Copilot',
      defaultBusinessName: 'Negocio ADIA'
    }
  },
  en: {
    common: {
      yes: 'Yes',
      no: 'No'
    },
    server: {
      corsNotAllowed: 'Origin not allowed by CORS',
      accessDenied: 'Access denied',
      routeNotFound: 'Route not found',
      foreignKeyConstraint: 'Cannot delete: item is used in other records',
      duplicateRecord: 'Duplicate record',
      validationError: 'Validation error',
      internalError: 'Internal server error'
    },
    auth: {
      noToken: 'Authentication token required',
      tokenExpired: 'Token expired',
      invalidToken: 'Invalid token',
      invalidTokenType: 'Invalid token type',
      userNotFound: 'User not found',
      accountDisabled: 'Account disabled',
      accountDisabledAdmin: 'Account disabled. Contact the administrator.',
      trialExpired: 'Trial period expired',
      loginRateLimit: 'Too many attempts. Try again in {{waitTime}} minutes.',
      invalidResourceTable: 'Resource not allowed',
      invalidResourceId: 'Invalid resource ID',
      resourceNotFound: 'Resource not found',
      forbidden: 'You do not have permission to access this resource',
      registerRequiredFields: 'Email, password, and business name are required',
      invalidEmail: 'Invalid email format',
      passwordMinLength: 'Password must be at least 8 characters',
      passwordMaxLength: 'Password must not exceed 128 characters',
      businessNameMinLength: 'Business name must be at least 2 characters',
      businessNameMaxLength: 'Business name must not exceed 255 characters',
      emailMaxLength: 'Email must not exceed 255 characters',
      emailAlreadyRegistered: 'This email is already registered',
      registerSuccess: 'User registered successfully',
      registerError: 'Error registering user',
      loginRequiredFields: 'Email and password are required',
      invalidCredentials: 'Incorrect email or password',
      loginSuccess: 'Login successful',
      loginError: 'Error logging in',
      logoutSuccess: 'Logged out successfully',
      logoutError: 'Error logging out',
      refreshTokenRequired: 'Refresh token is required',
      invalidRefreshToken: 'Invalid or expired refresh token',
      invalidUser: 'Invalid user',
      refreshError: 'Error refreshing token',
      rememberTokenRequired: 'Remember token is required',
      invalidOrExpiredToken: 'Invalid or expired token',
      sessionRestored: 'Session restored',
      restoreSessionError: 'Error restoring session',
      getUserError: 'Error getting user information',
      updateProfileNoFields: 'You must provide at least one field to update',
      currentPasswordRequired: 'You must provide your current password to change it',
      newPasswordMinLength: 'New password must be at least 8 characters',
      incorrectCurrentPassword: 'Current password is incorrect',
      updateProfileSuccess: 'Profile updated successfully',
      updateProfileError: 'Error updating profile',
      emailRequired: 'Email is required',
      forgotPasswordAccepted: 'If the email exists, you will receive instructions to reset your password',
      processRequestError: 'Error processing request',
      resetPasswordRequired: 'Token and new password are required',
      passwordUpdatedSuccess: 'Password updated successfully',
      resetPasswordError: 'Error resetting password'
    },
    rateLimit: {
      default: 'Too many requests. Please try again later.',
      globalApi: 'Too many requests from this IP. Please try again shortly.',
      authIp: 'Too many authentication attempts from this IP. Please try again later.',
      authSensitiveIp: 'Too many recovery or refresh requests. Please try again later.',
      tenantApi: 'API request limit reached. Please try again in a few seconds.',
      copilotChatBurst: 'You have sent too many consecutive queries to Copilot. Please wait a minute.',
      copilotChatDaily: 'You have reached your daily Copilot query limit. Try again tomorrow.',
      copilotSync: 'You have synced the profile too many times. Please wait a minute.',
      copilotProfile: 'Too many profile requests. Please try again in a few seconds.'
    },
    products: {
      statsError: 'Error getting statistics',
      listError: 'Error getting products',
      invalidId: 'Invalid product ID',
      notFound: 'Product not found',
      getError: 'Error getting product',
      nameRequired: 'Product name is required',
      priceRequiredValid: 'Price is required and must be a number greater than or equal to 0',
      createSuccess: 'Product created successfully',
      duplicate: 'A similar product already exists',
      createError: 'Error creating product',
      nameEmpty: 'Product name cannot be empty',
      nameMaxLength: 'Product name must not exceed 150 characters',
      priceValid: 'Price must be a number greater than or equal to 0',
      noUpdateFields: 'No fields provided to update',
      updateSuccess: 'Product updated successfully',
      updateError: 'Error updating product',
      deleteSuccess: 'Product deleted successfully',
      deleteInUse: 'Cannot delete: product is being used in orders',
      deleteError: 'Error deleting product'
    },
    openDays: {
      invalidStartDate: 'Invalid start_date format (use YYYY-MM-DD)',
      invalidEndDate: 'Invalid end_date format (use YYYY-MM-DD)',
      invalidDate: 'Invalid date format (use YYYY-MM-DD)',
      assumedOpenNote: 'No record, assumed open',
      isOpenBoolean: 'is_open must be true or false',
      markedOpen: 'Day marked as open',
      markedClosed: 'Day marked as closed',
      datesArrayRequired: 'An array of dates is required',
      datesBatchLimit: 'Cannot update more than 366 dates in a single request',
      itemValidDate: 'Each item must have a valid date (YYYY-MM-DD)',
      itemBooleanIsOpen: 'Each item must have a boolean is_open (true or false)',
      batchUpdated: '{{count}} days updated',
      notFound: 'Record not found',
      deleted: 'Record deleted'
    },
    orders: {
      itemsRequired: 'Order must include at least one item',
      itemValidProductId: 'Each item must have a valid product_id',
      itemPositiveQuantity: 'Each item must have a positive integer quantity (>= 1)',
      itemQuantityMax: 'Item quantity exceeds the maximum allowed',
      deliveryCostNumber: 'Delivery cost must be a valid non-negative number',
      deliveryCostNonNegative: 'Delivery cost cannot be negative or invalid',
      invalidDate: 'Invalid date format (use YYYY-MM-DD)',
      invalidId: 'Invalid order ID',
      notFound: 'Order not found',
      dayClosedCreate: 'Cannot create orders on a closed day',
      dayClosedUpdate: 'Cannot save orders on a closed day',
      productNotFoundOrUnauthorized: 'Product with ID {{productId}} not found or unauthorized',
      createSuccess: 'Order created successfully',
      updateSuccess: 'Order updated successfully',
      deleteSuccess: 'Order deleted successfully'
    },
    reports: {
      invalidDate: 'Invalid date format (use YYYY-MM-DD)',
      invalidStartDate: 'Invalid start_date format (use YYYY-MM-DD)',
      invalidEndDate: 'Invalid end_date format (use YYYY-MM-DD)',
      noOrdersForDate: 'No orders found for this date',
      csvHeaders: [
        'Date',
        'Order',
        'Product',
        'Quantity',
        'Unit Price',
        'Subtotal',
        'Delivery',
        'Delivery Fee',
        'Order Total'
      ],
      csvSummaryTitle: 'DAILY SUMMARY',
      csvTotalOrders: 'Total orders:',
      csvTotalSales: 'Total sales:',
      csvFilenamePrefix: 'sales'
    },
    copilot: {
      aiUnavailable: 'AI service temporarily unavailable',
      aiRateLimit: 'AI service rate limit reached. Please try again shortly.',
      aiBudgetExceeded: 'AI service temporarily unavailable due to operational limit',
      aiTimeout: 'The AI service took too long to respond',
      aiInputTooLarge: 'The query or context exceeds the allowed size',
      aiServiceError: 'Error communicating with the AI service',
      profileGetError: 'Error getting business profile',
      profileSaveError: 'Error saving business profile',
      syncFailed: 'Could not sync the vector knowledge base',
      chatInvalidMessage: 'Message must be between 1 and 2000 characters',
      chatFailed: 'Could not process the query in ADIA Copilot',
      defaultBusinessName: 'ADIA Business'
    }
  }
};

const normalizeExplicitLang = (value) => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase();
  if (trimmed === 'en' || trimmed.startsWith('en-')) return 'en';
  if (trimmed === 'es' || trimmed.startsWith('es-')) return 'es';
  return null;
};

/**
 * Resolve request language ('es' default, 'en' when requested via query, body, or Accept-Language).
 */
const resolveRequestLang = (req) => {
  if (!req) return 'es';

  const queryLang = normalizeExplicitLang(req.query?.lang);
  if (queryLang) return queryLang;

  const bodyLang = normalizeExplicitLang(req.body?.language);
  if (bodyLang) return bodyLang;

  const headerVal =
    typeof req.get === 'function'
      ? req.get('accept-language')
      : req.headers?.['accept-language'] || req.headers?.['Accept-Language'];

  if (typeof headerVal === 'string' && headerVal.trim() !== '') {
    const firstTag = headerVal.split(',')[0].split(';')[0].trim().toLowerCase();
    const primarySubtag = firstTag.split('-')[0];
    if (primarySubtag === 'en') {
      return 'en';
    }
  }

  return 'es';
};

/**
 * Lookup a localized message by dot-separated key with optional {{param}} interpolation.
 */
const tBackend = (lang, key, params = {}) => {
  const safeLang = lang === 'en' ? 'en' : 'es';
  const parts = String(key).split('.');

  const lookup = (dict) => {
    let cur = dict;
    for (const part of parts) {
      if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, part)) {
        cur = cur[part];
      } else {
        return undefined;
      }
    }
    return cur;
  };

  let value = lookup(TRANSLATIONS[safeLang]);
  if (value === undefined) {
    value = lookup(TRANSLATIONS.es);
  }
  if (value === undefined) {
    return key;
  }

  if (Array.isArray(value)) {
    return value;
  }

  if (typeof value === 'string' && params && typeof params === 'object') {
    return value.replace(/\{\{(\w+)\}\}/g, (_, paramKey) =>
      params[paramKey] !== undefined ? String(params[paramKey]) : `{{${paramKey}}}`
    );
  }

  return value;
};

/**
 * Strict YYYY-MM-DD format + real UTC calendar date validation (rejects e.g. 2026-02-31).
 */
const isValidDateString = (dateStr) => {
  if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) {
    return false;
  }

  const [yearStr, monthStr, dayStr] = dateStr.split('-');
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }

  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
};

module.exports = {
  TRANSLATIONS,
  resolveRequestLang,
  tBackend,
  isValidDateString
};
