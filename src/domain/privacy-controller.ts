/**
 * Responsable del tratamiento y contacto de privacidad (art. 13.1.a RGPD). Lo
 * comparten /privacidad y el formulario de sugerencias, que lo ofrece como
 * alternativa a la verificación antispam y para retirar el consentimiento del
 * correo. Solo lo aporta el propietario.
 */
export const PRIVACY_CONTROLLER = {
  name: "Jorge Arce Nicolás",
  contact: "jorgearcenicolas7@gmail.com",
} as const;

/**
 * Titular del sitio para el aviso legal (art. 10 LSSI). El NIF y el domicilio
 * los decide publicar el propietario: mientras valgan `null` no se muestran.
 * Si la web llega a tener ingresos (anuncios, donaciones, afiliación), la LSSI
 * los exige.
 */
export const SITE_OWNER: {
  name: string;
  contact: string;
  taxId: string | null;
  address: string | null;
} = {
  ...PRIVACY_CONTROLLER,
  taxId: null,
  address: null,
};

/** Repositorio público del código (licencia de atribución, véase LICENSE). */
export const SOURCE_REPOSITORY = "https://github.com/jorgearcenic7/fuelshift";
