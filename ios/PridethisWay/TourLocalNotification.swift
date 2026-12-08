import Foundation
import UserNotifications
import React

@objc(TourLocalNotification)
final class TourLocalNotification: NSObject {

  @objc static func requiresMainQueueSetup() -> Bool {
    false
  }

  @objc(requestPermission:rejecter:)
  func requestPermission(
    _ resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) { granted, error in
      if let error {
        reject("LOCAL_NOTIFICATION_PERMISSION_FAILED", error.localizedDescription, error)
        return
      }
      resolve(granted)
    }
  }

  @objc(showNotification:body:resolver:rejecter:)
  func showNotification(
    _ title: String,
    body: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    schedule(title, body: body, missedStop: false, resolver: resolve, rejecter: reject)
  }

  @objc(showMissedStop:body:resolver:rejecter:)
  func showMissedStop(
    _ title: String,
    body: String,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    schedule(title, body: body, missedStop: true, resolver: resolve, rejecter: reject)
  }

  private func schedule(
    _ title: String,
    body: String,
    missedStop: Bool,
    resolver resolve: @escaping RCTPromiseResolveBlock,
    rejecter reject: @escaping RCTPromiseRejectBlock
  ) {
    let content = UNMutableNotificationContent()
    content.title = title
    content.body = body
    content.sound = missedStop ? UNNotificationSound(named: UNNotificationSoundName("TourExit.wav")) : .default

    let request = UNNotificationRequest(
      identifier: missedStop ? "destination-missed" : "destination-ready",
      content: content,
      trigger: nil
    )
    UNUserNotificationCenter.current().add(request) { error in
      if let error {
        reject("LOCAL_NOTIFICATION_FAILED", error.localizedDescription, error)
      } else {
        resolve(true)
      }
    }
  }
}
