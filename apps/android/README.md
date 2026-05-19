# Android

Нативное приложение исполнителя собрано на **Expo (React Native)** в общей папке:

**`../worker-mobile`**

## Запуск на эмуляторе / телефоне

```bash
cd ../worker-mobile
npm install
npm run android
```

Перед запуском поднимите API: в корне репозитория `npm run dev` (порт **4000**).

Эмулятор Android по умолчанию обращается к API как `http://10.0.2.2:4000`.

На физическом устройстве:

```bash
EXPO_PUBLIC_API_URL=http://192.168.x.x:4000 npm run android
```

После `npx expo prebuild` нативный проект Gradle появится в `../worker-mobile/android/`.
