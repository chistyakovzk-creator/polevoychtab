# iOS

Нативное приложение исполнителя собрано на **Expo (React Native)** в общей папке:

**`../worker-mobile`**

## Запуск на iPhone / симуляторе

```bash
cd ../worker-mobile
npm install
npm run ios
```

Перед запуском поднимите API: в корне репозитория `npm run dev` (порт **4000**).

На физическом устройстве укажите IP вашего Mac:

```bash
EXPO_PUBLIC_API_URL=http://192.168.x.x:4000 npm run ios
```

После `npx expo prebuild` нативный Xcode-проект появится в `../worker-mobile/ios/`.
