import * as admin from 'firebase-admin';
import path from 'path';
import fs from 'fs';

let initialized = false;

export function initFCM() {
    if (initialized) return;
    try {
        const serviceAccountPath = path.resolve(__dirname, '../../firebase-service-account.json');
        
        if (fs.existsSync(serviceAccountPath)) {
            const serviceAccount = require(serviceAccountPath);
            admin.initializeApp({
                credential: admin.credential.cert(serviceAccount)
            });
            initialized = true;
            console.log('✅ Firebase Admin SDK inicializado para FCM.');
        } else {
            console.warn('⚠️ No se encontró firebase-service-account.json. Las notificaciones Push (FCM) están deshabilitadas.');
        }
    } catch (error) {
        console.error('❌ Error al inicializar Firebase Admin:', error);
    }
}

export async function sendPushNotification(token: string, payload: any) {
    if (!initialized || !token) return;

    try {
        const message = {
            data: payload,
            token: token,
        };

        const response = await admin.messaging().send(message);
        console.log(`[FCM] Push enviada con éxito: ${response}`);
    } catch (error) {
        console.error(`[FCM] Error al enviar Push a ${token}:`, error);
    }
}
